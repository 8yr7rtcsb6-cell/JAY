import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccount, type Account } from '../src/main/account/account'
import { createPortal, type Portal } from '../src/main/account/portal'
import { createVault, type Cipher } from '../src/main/cloud/vault'
import { createChoiceStore } from '../src/main/plan/choice'
import { createAuth, type Auth } from '../src/main/security/auth'
import { openDevice } from '../src/main/security/device'
import { createKeys } from '../src/main/security/keys'
import { createSecurityLog } from '../src/main/security/log'
import { createRegistry } from '../src/main/security/registry'
import type { Seal } from '../src/main/security/seal'
import { createJsonFile } from '../src/main/services/jsonFile'
import { createPocket, createRemote, type Remote } from '../src/main/sync/remote'
import { openOnline, serveOnline, type Online } from './onlineServer'

const EMAIL = 'ada@example.com'
const PASSWORD = 'quiet marble lantern'
const NEW = 'velvet harbour cactus'
const NO_STORE: Cipher = { isSecure: async () => false, seal: async () => Promise.reject(new Error('none')), open: async () => Promise.reject(new Error('none')) }
const stay = { email: EMAIL, password: PASSWORD, remember: true }

let online: Online
const cleanUp: (() => unknown)[] = []
beforeAll(async () => {
  online = await openOnline()
}, 30_000)
beforeEach(async () => {
  await online.empty()
  online.onMail = (back) => void fetch(`${back}?code=good`).catch(() => undefined)
})
afterEach(async () => {
  for (const end of cleanUp.splice(0)) await end()
})

interface Computer {
  portal: Portal
  auth: Auth
  /** The online side of whoever is in. */
  account: () => Account
  /** What locks the work. It must stay the same through every change of the password. */
  seal: () => Seal
  paths: string[]
  offline: { yes: boolean }
  /** JAY closed and started again. */
  leave: () => Promise<void>
}

/** A computer of its own, with its own folder. Only the server is shared. */
async function computer(): Promise<Computer> {
  const root = await mkdtemp(join(tmpdir(), 'jay-portal-'))
  const served = await serveOnline(online)
  cleanUp.push(served.close)
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  const device = await openDevice(createJsonFile(join(root, 'security', 'device.json')), NO_STORE, true)
  const log = await createSecurityLog(createJsonFile(join(root, 'security', 'log.json')), Date.now, true)
  cleanUp.push(log.settled)
  let account: Account | null = null
  let own: Seal | null = null
  const offline = { yes: false }
  const remoteOf = (vault: ReturnType<typeof createPocket>): Remote => createRemote({ project: served.project, vault, mayConnect: () => !offline.yes })
  const auth = createAuth({
    root, registry: await createRegistry(root, device), device, log, keys: createKeys({ memory: 64, rounds: 1 }), now: Date.now,
    open: async ({ id, email, seal, folder }) => {
      own = seal
      const home = folder ?? join(root, 'accounts', id, 'home')
      account = createAccount({
        remote: remoteOf(await createVault(createJsonFile(join(home, 'keys.json')), NO_STORE, seal)), choices: await createChoiceStore(createJsonFile(join(home, 'plan.json'))),
        openBrowser: async () => undefined, onSignIn: async () => undefined, charging: false, now: Date.now, port,
        linked: { get: () => portal.isLinked(email), set: (linked) => portal.link(email, { linked }) }
      })
      return { close: async () => account?.leave().then(() => void (account = null)) }
    },
    flush: async () => undefined, startAfresh: () => undefined, approve: async () => true, checks: async () => []
  })
  const portal: Portal = await createPortal({ auth, remote: remoteOf(createPocket()), file: createJsonFile(join(root, 'security', 'door.json')), opened: () => account, now: Date.now, port })
  cleanUp.push(() => auth.signOut().catch(() => undefined))
  return {
    portal, auth, paths: served.paths, offline, leave: () => auth.signOut(),
    seal: () => {
      if (!own) throw new Error('Nobody was in')
      return own
    },
    account: () => {
      if (!account) throw new Error('Nobody is in')
      return account
    }
  }
}

describe('JAY’s first page', () => {
  it('makes one account for here and online, with one recovery code', async () => {
    const first = await computer()
    const made = await first.portal.register({ ...stay, online: true })
    expect(made).toMatchObject({ scope: 'both', code: expect.stringMatching(/^[0-9A-Z-]+$/) as string, state: { me: { email: EMAIL }, door: { email: EMAIL, ask: null } } })
    expect(await first.account().state()).toMatchObject({ email: EMAIL, linked: true })
    await first.leave()

    // The code opens both.
    const renewed = await first.portal.recover({ email: EMAIL, code: made.code ?? '', password: NEW, remember: true })
    expect(renewed).toMatchObject({ scope: 'both', notice: '' })
    expect(await (await computer()).portal.signIn({ ...stay, password: NEW })).toMatchObject({ state: { me: { email: EMAIL } } })
  })

  it('opens the same account on another computer, with work and a key of its own', async () => {
    const [first, second] = [await computer(), await computer()]
    await first.portal.register({ ...stay, online: true })
    const there = await second.portal.signIn(stay)
    // Its work is locked anew here, so this computer has a code of its own.
    expect(there).toMatchObject({ scope: 'here', code: expect.any(String) as string, state: { me: { email: EMAIL, role: 'admin' } } })
    expect(() => second.seal().openText(first.seal().closeText('work', 'a'), 'a')).toThrow()
    expect(await first.account().sessions()).toHaveLength(2)
    await expect((await computer()).portal.signIn({ ...stay, password: 'not the password' })).rejects.toThrow('don’t match')
  })

  it('opens without the internet once it knows the account', async () => {
    const { portal, offline, leave } = await computer()
    await portal.register({ ...stay, online: true })
    await leave()
    offline.yes = true
    expect((await portal.signIn(stay)).state.me?.email).toBe(EMAIL)
  })

  it('never shows the server the password of an account that is only here', async () => {
    const { portal, auth, paths, leave } = await computer()
    expect(await portal.register({ ...stay, online: false })).toMatchObject({ scope: 'here' })
    await leave()
    await expect(portal.signIn({ ...stay, password: 'a wrong password' })).rejects.toThrow('match')
    await portal.signIn(stay)
    await portal.changePassword({ password: PASSWORD, next: NEW })
    await expect(portal.register({ ...stay, online: true })).rejects.toThrow('already an account')
    expect(paths).toEqual([])
    expect((await auth.state()).me?.email).toBe(EMAIL)
  })

  it('asks for the old password after it was changed on another computer, and keeps the work', async () => {
    const [first, second] = [await computer(), await computer()]
    await first.portal.register({ ...stay, online: true })
    await second.portal.signIn(stay)
    const work = second.seal().closeText('work', 'a')
    await second.leave()
    expect(await first.portal.changePassword({ password: PASSWORD, next: NEW })).toMatchObject({ notice: expect.stringContaining('online account too') as string })

    expect(await second.portal.signIn({ ...stay, password: NEW })).toMatchObject({ state: { me: null, door: { ask: 'old', email: EMAIL } } })
    await expect(second.portal.bring('not it either')).rejects.toThrow('match')
    expect(await second.portal.bring(PASSWORD)).toMatchObject({ code: null, state: { me: { email: EMAIL }, door: { ask: null } } })
    expect(second.seal().openText(work, 'a')).toBe('work')
    await second.leave()
    expect((await second.portal.signIn({ ...stay, password: NEW })).state.me).not.toBeNull()
  })

  it('sets a new password through the email, on a computer that knows nobody yet', async () => {
    await (await computer()).portal.register({ ...stay, online: true })
    const { portal } = await computer()
    online.proofs.set('good', { email: EMAIL, id: '00000000-0000-4000-8000-00000000000a' })
    expect(await portal.forgot({ email: EMAIL, remember: false })).toMatchObject({ state: { me: null, door: { ask: 'new', email: EMAIL } } })
    await expect(portal.setPassword('short')).rejects.toThrow('12')
    expect(await portal.setPassword(NEW)).toMatchObject({ state: { me: { email: EMAIL }, door: { ask: null } } })
    await expect((await computer()).portal.signIn(stay)).rejects.toThrow('don’t match')
  })

  it('goes back to the start when someone stops halfway', async () => {
    await (await computer()).portal.register({ ...stay, online: true })
    const { portal } = await computer()
    online.onMail = () => undefined
    const waiting = expect(portal.forgot({ email: EMAIL, remember: true })).rejects.toThrow('cancelled')
    await vi.waitFor(() => expect(online.mails).toHaveLength(1))
    expect((await portal.cancel()).state.door.ask).toBeNull()
    await waiting
    await expect(portal.setPassword(NEW)).rejects.toThrow('too long')
  })

  it('makes no account here when new ones are switched off', async () => {
    await (await computer()).portal.register({ email: 'someone@example.com', password: PASSWORD, remember: true, online: true })
    const { portal, auth, leave } = await computer()
    await portal.register({ ...stay, online: false })
    await auth.setPolicy({ policy: { mayRegister: false, idleMinutes: 15 }, password: PASSWORD } as never)
    await leave()
    await expect(portal.signIn({ email: 'someone@example.com', password: PASSWORD, remember: true })).rejects.toThrow('switched off')
  })

  it('remembers the email only for whoever wants that, and never the password', async () => {
    const { portal, leave, account } = await computer()
    await portal.register({ ...stay, remember: false, online: true })
    expect((await portal.state()).door).toMatchObject({ email: '', remember: false })
    expect(await account().sessions()).toHaveLength(1)
    await leave()
    expect((await online.db.query('select id from private.sessions')).rows).toHaveLength(0)
    await portal.signIn(stay)
    expect((await portal.state()).door).toMatchObject({ email: EMAIL, remember: true })
    await vi.waitFor(async () => expect((await online.db.query('select id from private.sessions')).rows).toHaveLength(1))
  })
})
