import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccount, type Account } from '../src/main/account/account'
import { createVault } from '../src/main/cloud/vault'
import { parseLogin, parsePlanChoice } from '../src/main/ipc/account'
import { createChoiceStore, type ChoiceStore } from '../src/main/plan/choice'
import { createJsonFile } from '../src/main/services/jsonFile'
import { createRemote, type Remote } from '../src/main/sync/remote'
import { openOnline, serveOnline, type Online } from './onlineServer'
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
  remote: Remote
  paths: string[]
  onSignIn: ReturnType<typeof vi.fn>
  port: number
  allowed: { yes: boolean }
  linked: { is: boolean }
}

let online: Online
beforeAll(async () => {
  online = await openOnline()
}, 30_000)
beforeEach(async () => {
  await online.empty()
  online.proofs.clear()
  online.onMail = (back) => void fetch(`${back}?code=good`).catch(() => undefined)
})
const EMAIL = 'someone@example.com'
const PASSWORD = 'quiet marble lantern'
const credentials = { email: EMAIL, password: PASSWORD, create: false }

async function bench({ browser = async (back) => fetch(`${back}?code=good`), on = { google: true, apple: true }, charging = false }: { browser?: Browser; on?: object; charging?: boolean } = {}): Promise<Bench> {
  const { project, paths, close } = await serveOnline(online, on)
  cleanUp.push(close)
  const folder = await mkdtemp(join(tmpdir(), 'jay-account-'))
  const allowed = { yes: true }
  const linked = { is: false }
  const service = createRemote({ project, vault: await createVault(plainFile(join(folder, 'session.json')), cipher, testSeal()), mayConnect: () => allowed.yes })
  const choices = await createChoiceStore(createJsonFile(join(folder, 'plan.json')))
  const onSignIn = vi.fn(async () => undefined)
  const port = await freePort()
  const remote: Remote = { ...service, signOut: async () => { await service.signOut(); await choices.leave(2) } }
  const account = createAccount({
    remote, choices, onSignIn, charging, now: () => 1, port,
    linked: { get: () => linked.is, set: async (is) => void (linked.is = is) },
    openBrowser: async (address) => {
      const url = new URL(address)
      void browser(url.searchParams.get('redirect_to') ?? '', url)
    }
  })
  return { account, choices, remote, paths, onSignIn, port, allowed, linked }
}
const prove = (email = EMAIL): void => void online.proofs.set('good', { email, id: '00000000-0000-4000-8000-00000000000a' })

describe('signing in with the browser', () => {
  it('goes to the right service and comes back with an account that still has to pick a plan', async () => {
    let opened: URL | undefined
    const { account, onSignIn, port } = await bench({ browser: async (back, address) => { opened = address; return fetch(`${back}?code=good`) } })
    prove()
    expect(await account.signInWith('google')).toMatchObject({ email: EMAIL, confirmed: true, mustChoose: true, choice: null })
    expect(opened?.pathname).toBe('/auth/v1/authorize')
    expect(Object.fromEntries(opened?.searchParams ?? [])).toMatchObject({ provider: 'google', redirect_to: `http://127.0.0.1:${port}/signed-in`, code_challenge_method: 's256' })
    expect(onSignIn).toHaveBeenCalledExactlyOnceWith({ email: EMAIL, confirmed: true, isNew: true })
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
    prove()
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

describe('an online account', () => {
  it('comes back through the link in the email, and a new password is due', async () => {
    const { account, remote } = await bench()
    await account.signIn({ ...credentials, create: true })
    await account.signOut()
    prove()
    expect(await account.forgot(EMAIL)).toMatchObject({ email: EMAIL, mustSetPassword: true, confirmed: true })
    expect(online.mails.map(({ email }) => email)).toEqual([EMAIL])
    expect(await account.setPassword({ password: '', next: 'velvet harbour cactus' })).toMatchObject({ mustSetPassword: false })
    // The address was never shown to be theirs before, so everything from then is gone.
    await account.signOut()
    await expect(account.signIn(credentials)).rejects.toThrow('don’t match')
    await account.signIn({ ...credentials, password: 'velvet harbour cactus' })
    await expect(remote.setPassword({ password: 'wrong', next: 'another fine password' })).rejects.toThrow('isn’t the password')
  })
  it('lets nobody in with a link that belongs to another request', async () => {
    const { account } = await bench()
    await account.signIn({ ...credentials, create: true })
    await account.signOut()
    online.onMail = (back) => void fetch(`${back}-elsewhere?code=good`)
    const waiting = account.forgot(EMAIL)
    setTimeout(() => account.cancel(), 200)
    await expect(waiting).rejects.toThrow('cancelled')
    expect((await account.state()).email).toBeNull()
  })
  it('confirms its address without signing anyone out', async () => {
    const { account } = await bench()
    expect(await account.signIn({ ...credentials, create: true })).toMatchObject({ confirmed: false, recovery: expect.any(String) as string })
    prove()
    expect(await account.confirm()).toMatchObject({ email: EMAIL, confirmed: true, recovery: null })
    expect(await account.sessions()).toHaveLength(1)
  })
  it('shows its other devices, ends one of them, or all', async () => {
    const [first, second] = [await bench(), await bench()]
    await first.account.signIn({ ...credentials, create: true })
    await second.account.signIn(credentials)
    const other = (await first.account.sessions()).find(({ current }) => !current)
    expect(await first.account.endSession(other?.id ?? '')).toMatchObject([{ current: true }])
    await expect(second.remote.pull(0)).rejects.toThrow('Sign in again')
    await second.account.signIn(credentials)
    expect(await second.account.signOutEverywhere()).toMatchObject({ email: null })
    await expect(first.remote.pull(0)).rejects.toThrow('Sign in again')
  })
  it('is only signed out at the end when nobody wanted to be remembered', async () => {
    const { account } = await bench()
    await account.signIn({ ...credentials, create: true, remember: true })
    await account.leave()
    expect((await account.state()).email).toBe(EMAIL)
    await account.signIn({ ...credentials, remember: false })
    await account.leave()
    expect((await account.state()).email).toBeNull()
  })
})

describe('picking a plan', () => {
  it('remembers it in the account, so another computer doesn’t ask again', async () => {
    const { account, choices } = await bench()
    await account.signIn({ ...credentials, create: true })
    expect(await account.choose({ plan: 'professional', billing: 'annual' })).toMatchObject({ mustChoose: false, choice: { plan: 'professional', billing: 'annual', at: 1 } })
    expect(await account.signOut()).toMatchObject({ email: null, choice: { plan: 'community', account: null } })
    expect(await account.signIn(credentials)).toMatchObject({ mustChoose: false, choice: { plan: 'professional' } })
    expect(choices.get()?.account).toMatch(/^[0-9a-f-]{36}$/)
    expect(await (await bench()).account.signIn(credentials)).toMatchObject({ mustChoose: false, choice: { plan: 'professional' } })
  })

  it('needs an account for Professional but not for Community', async () => {
    const { account, paths } = await bench()
    await expect(account.choose({ plan: 'professional', billing: 'monthly' })).rejects.toThrow('Sign in first')
    expect(await account.choose({ plan: 'community', billing: 'monthly' })).toMatchObject({ email: null, mustChoose: false, choice: { plan: 'community' } })
    expect(paths).toEqual([])
  })

  it('can’t open Professional with a click once it costs money', async () => {
    const { account } = await bench({ charging: true })
    await account.signIn({ ...credentials, create: true })
    await expect(account.choose({ plan: 'professional', billing: 'monthly' })).rejects.toThrow('can’t be bought yet')
  })

  it('takes nonsense from nobody', async () => {
    const { account } = await bench()
    await account.signIn({ ...credentials, create: true })
    await online.db.exec(`update private.accounts set settings = '{"plan": {"plan": "owner", "billing": "never", "at": "x"}}'`)
    expect(await account.signIn(credentials)).toMatchObject({ choice: null, mustChoose: true })
    for (const bad of [null, 'professional', { plan: 'professional' }, { plan: 'x', billing: 'annual' }]) expect(() => parsePlanChoice(bad)).toThrow(TypeError)
    expect(() => parseLogin('github')).toThrow(TypeError)
  })
})
