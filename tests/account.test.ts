import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAccount, type Account } from '../src/main/account/account'
import { createVault } from '../src/main/cloud/vault'
import { parseLogin, parsePlanChoice } from '../src/main/ipc/account'
import { createChoiceStore, type ChoiceStore } from '../src/main/plan/choice'
import { createJsonFile } from '../src/main/services/jsonFile'
import { createRemote } from '../src/main/sync/remote'
import { plainFile, testSeal } from './safe'

const cleanUp: (() => void)[] = []
afterEach(() => cleanUp.splice(0).forEach((end) => end()))
const cipher = { isSecure: async () => true, seal: async (text: string) => Buffer.from(text).reverse(), open: async (sealed: Buffer) => Buffer.from(sealed).reverse().toString() }

const freePort = async (): Promise<number> => {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** What the user does in their browser, given the address JAY opened. */
type Browser = (back: string, address: URL) => Promise<unknown>

interface Bench {
  account: Account
  choices: ChoiceStore
  /** The part of the account Supabase keeps for the user. */
  metadata: Record<string, unknown>
  paths: string[]
  passwords: string[]
  onSignIn: ReturnType<typeof vi.fn>
  port: number
  allowed: { yes: boolean }
}

async function bench({ browser = async (back) => fetch(`${back}?code=good`), on = { google: true, apple: true }, charging = false }: { browser?: Browser; on?: object; charging?: boolean } = {}): Promise<Bench> {
  const metadata: Record<string, unknown> = {}
  const paths: string[] = []
  const passwords: string[] = []
  let challenge = ''
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const path = request.url ?? ''
      paths.push(`${request.method} ${path}`)
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      const send = (status: number, answer: unknown): void => void response.writeHead(status).end(JSON.stringify(answer))
      if (path === '/auth/v1/settings') return send(200, { external: on })
      if (path.startsWith('/auth/v1/recover')) {
        challenge = String(body['code_challenge'])
        void browser(new URL(path, 'http://x').searchParams.get('redirect_to') ?? '', new URL(path, 'http://x'))
        return send(200, {})
      }
      if (path === '/auth/v1/user') {
        if (body['password']) passwords.push(String(body['password']))
        Object.assign(metadata, body['data'])
        return send(200, {})
      }
      // Like Supabase: the code only counts together with the verifier that belongs to it.
      if (path.endsWith('pkce') && createHash('sha256').update(String(body['code_verifier'])).digest('base64url') !== challenge) return send(400, { error_code: 'bad_code_verifier' })
      send(200, { access_token: 'pass', refresh_token: 'again', expires_in: 3600, user: { id: 'u', email: 'someone@example.com', user_metadata: metadata } })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanUp.push(() => void server.close())
  const folder = await mkdtemp(join(tmpdir(), 'jay-account-'))
  const allowed = { yes: true }
  const service = createRemote({
    project: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: 'public' },
    vault: await createVault(plainFile(join(folder, 'session.json')), cipher, testSeal()), mayConnect: () => allowed.yes
  })
  const choices = await createChoiceStore(createJsonFile(join(folder, 'plan.json')))
  const onSignIn = vi.fn(async () => undefined)
  const port = await freePort()
  const account = createAccount({
    remote: { ...service, signOut: async () => { await service.signOut(); await choices.leave(2) } },
    choices, onSignIn, charging, now: () => 1, port,
    openBrowser: async (address) => {
      const url = new URL(address)
      challenge = url.searchParams.get('code_challenge') ?? ''
      void browser(url.searchParams.get('redirect_to') ?? '', url)
    }
  })
  return { account, choices, metadata, paths, passwords, onSignIn, port, allowed }
}
const credentials = { email: 'someone@example.com', password: 'correct horse', create: false }

describe('signing in with the browser', () => {
  it('goes to the right service and comes back with an account that still has to pick a plan', async () => {
    let opened: URL | undefined
    const { account, onSignIn, port } = await bench({ browser: async (back, address) => { opened = address; return fetch(`${back}?code=good`) } })
    expect(await account.signInWith('google')).toMatchObject({ email: 'someone@example.com', mustChoose: true, choice: null })
    expect(opened?.pathname).toBe('/auth/v1/authorize')
    expect(Object.fromEntries(opened?.searchParams ?? [])).toMatchObject({ provider: 'google', redirect_to: `http://127.0.0.1:${port}/signed-in`, code_challenge_method: 's256' })
    expect(onSignIn).toHaveBeenCalledTimes(1)
    // Nobody can knock at the door afterwards.
    await expect(fetch(`http://127.0.0.1:${port}/signed-in?code=late`)).rejects.toThrow()
  })

  it('ignores everything that isn’t the way back', async () => {
    const answers: number[] = []
    const { account } = await bench({
      browser: async (back) => {
        for (const [path, options] of [['/', {}], ['/signed-in', {}], ['/signed-in?code=bad', { method: 'POST' }]] as const) answers.push((await fetch(new URL(path, back), options)).status)
        return fetch(`${back}?code=good`)
      }
    })
    expect((await account.signInWith('apple')).email).toBe('someone@example.com')
    expect(answers).toEqual([404, 400, 404])
  })

  it('says so when the user cancels, there or here', async () => {
    const there = await bench({ browser: async (back) => fetch(`${back}?error=access_denied`) })
    await expect(there.account.signInWith('google')).rejects.toThrow('cancelled in the browser')
    const here = await bench({ browser: async () => here.account.cancel() })
    await expect(here.account.signInWith('google')).rejects.toThrow('Sign-in cancelled')
    // And the door is free for another try.
    const again = createServer()
    await new Promise<void>((resolve, reject) => again.once('error', reject).listen(here.port, '127.0.0.1', resolve))
    again.close()
  })

  it('opens no browser when the service is switched off or JAY is local-only', async () => {
    const browser = vi.fn(async () => undefined)
    const { account, allowed } = await bench({ browser, on: { google: false, apple: false, email: true } })
    expect(await account.logins()).toEqual([])
    await expect(account.signInWith('google')).rejects.toThrow('isn’t switched on')
    allowed.yes = false
    await expect(account.signInWith('google')).rejects.toThrow('Local-only mode')
    expect(browser).not.toHaveBeenCalled()
  })
})

describe('a forgotten online password', () => {
  it('comes back through the link in the email, and a new one is due', async () => {
    const { account, passwords, paths } = await bench()
    expect(await account.forgot('someone@example.com')).toMatchObject({ email: 'someone@example.com', mustSetPassword: true })
    expect(await account.setPassword('a brand new one')).toMatchObject({ mustSetPassword: false })
    expect(passwords).toEqual(['a brand new one'])
    expect(paths.filter((path) => path.startsWith('POST /auth/v1/recover'))).toHaveLength(1)
  })
  it('lets nobody in with a link that belongs to another request', async () => {
    const { account } = await bench({ browser: async (back) => fetch(`${back.replace(/[^/]+$/, 'signed-in-elsewhere')}?code=good`) })
    const waiting = account.forgot('someone@example.com')
    setTimeout(() => account.cancel(), 200)
    await expect(waiting).rejects.toThrow()
    expect((await account.state()).email).toBeNull()
  })
  it('signs out on every computer', async () => {
    const { account, paths } = await bench()
    await account.signInWith('google')
    expect(await account.signOutEverywhere()).toMatchObject({ email: null })
    expect(paths.some((path) => path.startsWith('POST /auth/v1/logout') && path.includes('global'))).toBe(true)
  })
})

describe('picking a plan', () => {
  it('remembers it in the account, so another computer doesn’t ask again', async () => {
    const { account, metadata, choices } = await bench()
    await account.signIn(credentials)
    expect(await account.choose({ plan: 'professional', billing: 'annual' })).toMatchObject({ mustChoose: false, choice: { plan: 'professional', billing: 'annual', at: 1 } })
    expect(metadata).toEqual({ jay_plan: { plan: 'professional', billing: 'annual', at: 1 } })

    expect(await account.signOut()).toMatchObject({ email: null, choice: { plan: 'community', account: null } })
    expect(await account.signIn(credentials)).toMatchObject({ mustChoose: false, choice: { plan: 'professional' } })
    expect(choices.get()?.account).toBe('u')
  })

  it('needs an account for Professional but not for Community', async () => {
    const { account, paths } = await bench()
    await expect(account.choose({ plan: 'professional', billing: 'monthly' })).rejects.toThrow('Sign in first')
    expect(await account.choose({ plan: 'community', billing: 'monthly' })).toMatchObject({ email: null, mustChoose: false, choice: { plan: 'community' } })
    expect(paths).toEqual([])
  })

  it('can’t open Professional with a click once it costs money', async () => {
    const { account } = await bench({ charging: true })
    await account.signIn(credentials)
    await expect(account.choose({ plan: 'professional', billing: 'monthly' })).rejects.toThrow('can’t be bought yet')
  })

  it('takes nonsense from nobody', async () => {
    const { account, metadata } = await bench()
    metadata['jay_plan'] = { plan: 'owner', billing: 'never', at: 'x' }
    expect(await account.signIn(credentials)).toMatchObject({ choice: null, mustChoose: true })
    for (const bad of [null, 'professional', { plan: 'professional' }, { plan: 'x', billing: 'annual' }]) expect(() => parsePlanChoice(bad)).toThrow(TypeError)
    expect(() => parseLogin('github')).toThrow(TypeError)
  })
})
