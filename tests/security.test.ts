import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { passwordProblem, SESSION_HOURS } from '../src/shared/security'
import type { Cipher } from '../src/main/cloud/vault'
import { parseEntrance, parseNewPassword, parsePolicy, parseRole } from '../src/main/ipc/auth'
import { createLibraryStore } from '../src/main/memory/store'
import { createAuth, type Auth, type Entry } from '../src/main/security/auth'
import { openDevice } from '../src/main/security/device'
import { createKeys, newKey, newRecoveryCode, readRecoveryCode } from '../src/main/security/keys'
import { createSecurityLog, type SecurityLog } from '../src/main/security/log'
import { createRegistry, hasAccounts } from '../src/main/security/registry'
import { createSafe, sealFolder } from '../src/main/security/safe'
import { createSeal, SealError } from '../src/main/security/seal'
import { createJsonFile } from '../src/main/services/jsonFile'
import { testSeal } from './safe'

const HOUR = 60 * 60_000
const PASSWORD = 'violet tractor marble'
const OTHER = 'pepper ladder cloud nine'
const ADA = { email: 'ada@example.com', password: PASSWORD }
const BOB = { email: 'bob@example.com', password: OTHER }
/** Quick, because these tests are about the rules around it. The real cost has a test of its own. */
const keys = createKeys({ memory: 64, rounds: 1 })

let root = ''
let clock = 0
let running: Bench | null = null
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'jay-security-'))
  clock = Date.UTC(2026, 11, 26, 9)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  await running?.log.settled()
  running = null
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const flip = (text: string): string => [...text].reverse().join('')
/** Another computer, or another login on this one, can't open what this one sealed. */
const store = (name: string): Cipher => ({
  isSecure: async () => true,
  seal: async (text) => Buffer.from(`${name}|${flip(text)}`),
  open: async (sealed) => {
    const [by = '', text = ''] = sealed.toString().split('|')
    if (by !== name) throw new Error('Not from this store')
    return flip(text)
  }
})
const NO_STORE: Cipher = { isSecure: async () => false, seal: async () => Promise.reject(new Error('none')), open: async () => Promise.reject(new Error('none')) }

interface Bench {
  auth: Auth
  log: SecurityLog
  /** What the rest of JAY got at the last sign-in. */
  entry: () => Entry
  closed: ReturnType<typeof vi.fn>
  flush: ReturnType<typeof vi.fn<() => Promise<void>>>
  startAfresh: ReturnType<typeof vi.fn>
  approve: ReturnType<typeof vi.fn<() => Promise<boolean>>>
}
/** JAY starting, with everything read from the disk again. */
async function start(cipher = store('this computer')): Promise<Bench> {
  await running?.log.settled()
  const isNew = !(await hasAccounts(root))
  const device = await openDevice(createJsonFile(join(root, 'security', 'device.json')), cipher, isNew)
  const file = createJsonFile(join(root, 'security', 'log.json'), { close: (text) => device.seal.close(Buffer.from(text), 'log'), open: (content) => device.seal.open(content, 'log').toString() })
  const log = await createSecurityLog(file, () => clock, isNew)
  let last: Entry | null = null
  const closed = vi.fn()
  const flush = vi.fn(async () => undefined)
  const startAfresh = vi.fn()
  const approve = vi.fn(async () => true)
  const auth = createAuth({
    root, registry: await createRegistry(root, device), device, log, keys, now: () => clock,
    open: async (entry) => {
      last = entry
      return { close: async () => void closed() }
    },
    flush, startAfresh, approve, checks: async () => []
  })
  running = {
    auth, log, closed, flush, startAfresh, approve,
    entry: () => {
      if (!last) throw new Error('Nobody signed in')
      return last
    }
  }
  return running
}
const types = ({ log }: Bench): string[] => log.all().map(({ type }) => type)
const accountFiles = async (id: string): Promise<string[]> => [join(root, 'accounts', id, 'account.json'), join(root, 'security', 'accounts', `${id}.json`)]
/** Like someone with a text editor. */
async function edit(id: string, change: (account: Record<string, unknown>) => void): Promise<void> {
  for (const file of await accountFiles(id)) {
    const account = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    change(account)
    await writeFile(file, JSON.stringify(account))
  }
}
const idOf = (state: Awaited<ReturnType<Auth['state']>>): string => state.me?.id ?? ''
async function everything(): Promise<string> {
  const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  return (await Promise.all(files.map(async (entry) => (await readFile(join(entry.parentPath, entry.name))).toString('latin1')))).join('\n')
}
/** An administrator and an ordinary user, both signed out. */
async function two(): Promise<Bench & { ada: string; bob: string; adaCode: string }> {
  const bench = await start()
  const ada = await bench.auth.register(ADA)
  await bench.auth.signOut()
  const bob = await bench.auth.register(BOB)
  await bench.auth.signOut()
  return { ...bench, ada: idOf(ada.state), bob: idOf(bob.state), adaCode: ada.code }
}

describe('password hashing', () => {
  it('is Argon2id with 64 MiB and three rounds, and agrees with the reference implementation', async () => {
    const real = createKeys()
    const hash = await real.hash('pw')
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/)
    expect(await real.verify('pw', hash)).toBe(true)
    expect(await real.verify('pW', hash)).toBe(false)
    // Made by the C library of Argon2's authors.
    expect(await real.verify('pw', '$argon2id$v=19$m=65536,t=3,p=1$gMbxwXskyhOIjgJAYCNmhA$aVSItUM5aKAE9dIK9BVMIfkXZ+dGAiGj5Xoyk0I7ZFs')).toBe(true)
  })
  it('uses a new salt each time, also for the lock around the key', async () => {
    const [a, b] = [await keys.hash(PASSWORD), await keys.hash(PASSWORD)]
    expect(a.split('$')[4]).not.toBe(b.split('$')[4])
    expect(a).not.toBe(b)
    const key = newKey()
    const [c, d] = [await keys.lockWithPassword(key, 'x', PASSWORD), await keys.lockWithPassword(key, 'x', PASSWORD)]
    expect(c.salt).not.toBe(d.salt)
    // The stored hash is made with another salt, so it is no help in opening the lock.
    expect(Buffer.from(c.salt, 'base64').toString('base64').replace(/=+$/, '')).not.toBe(a.split('$')[4])
    expect(await keys.openWithPassword(c, 'x', PASSWORD)).toEqual(key)
    expect(await keys.openWithPassword(c, 'x', OTHER)).toBeNull()
    expect(await keys.openWithPassword(c, 'someone else', PASSWORD)).toBeNull()
  })
  it('takes the same password however the letters are put together', async () => {
    expect(await keys.verify('Cafe\u0301 au lait', await keys.hash('Caf\u00e9 au lait'))).toBe(true)
  })
  it('refuses what people guess first', () => {
    for (const bad of ['short', 'aaaaaaaaaaaaaaa', 'abababababababab', 'password12345', '123456789012', 'qwertyuiop12', 'ada.lovelace-2026', 'x'.repeat(129)]) expect(passwordProblem(bad, 'ada.lovelace@example.com'), bad).not.toBeNull()
    for (const good of [PASSWORD, OTHER, 'kQ9#vL2!xZ7$wP', 'мой длинный пароль']) expect(passwordProblem(good, 'ada@example.com'), good).toBeNull()
  })
  it('gives recovery codes with 160 random bits, and forgives how they are typed', () => {
    const code = newRecoveryCode()
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(newRecoveryCode()).not.toBe(code)
    expect(readRecoveryCode(` ${code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l')} `)).toBe(code.replaceAll('-', ''))
    expect(readRecoveryCode(code.slice(1))).toBeNull()
    const lock = keys.lockWithCode(Buffer.alloc(32, 5), 'x', code)
    expect(keys.openWithCode(lock, 'x', code)).toEqual(Buffer.alloc(32, 5))
    expect(keys.openWithCode(lock, 'x', newRecoveryCode())).toBeNull()
  })
})

describe('encryption', () => {
  it('uses a new nonce each time and notices every changed byte', () => {
    const seal = testSeal()
    const sealed = seal.close(Buffer.from('a secret'), 'here')
    const nonces = new Set(Array.from({ length: 2000 }, () => seal.close(Buffer.from('a secret'), 'here').subarray(4, 16).toString('hex')))
    expect(nonces.size).toBe(2000)
    expect(seal.open(sealed, 'here').toString()).toBe('a secret')
    for (let index = 0; index < sealed.length; index++) {
      const broken = Buffer.from(sealed)
      broken[index] = (broken[index] ?? 0) ^ 1
      expect(() => seal.open(broken, 'here')).toThrow(SealError)
    }
    expect(() => seal.open(sealed.subarray(0, -1), 'here')).toThrow(SealError)
  })
  it('opens only with the right key, in the right place, until the key is wiped', () => {
    const seal = testSeal()
    const sealed = seal.closeText('a secret', 'mine')
    expect(() => testSeal(8).openText(sealed, 'mine')).toThrow(SealError)
    expect(() => seal.openText(sealed, 'yours')).toThrow(SealError)
    expect(() => createSeal(Buffer.alloc(16))).toThrow(SealError)
    seal.forget()
    expect(() => seal.openText(sealed, 'mine')).toThrow(SealError)
    expect(() => seal.closeText('more', 'mine')).toThrow(SealError)
  })
  it('keeps files inside the account’s folder, and refuses one that was swapped', async () => {
    const safe = createSafe(root, testSeal())
    await safe.write(join(root, 'a'), Buffer.from('A'))
    await safe.write(join(root, 'b'), Buffer.from('B'))
    await writeFile(join(root, 'b'), await readFile(join(root, 'a')))
    expect((await safe.read(join(root, 'a'))).toString()).toBe('A')
    await expect(safe.read(join(root, 'b'))).rejects.toThrow(SealError)
    await expect(safe.read(join(root, '..', 'elsewhere'))).rejects.toThrow('outside')
    if (process.platform !== 'win32') expect((await stat(join(root, 'a'))).mode & 0o777).toBe(0o600)
  })
})

describe('accounts', () => {
  it('make the first one administrator and everyone after that a user', async () => {
    const { auth } = await start()
    expect(await auth.state()).toEqual({ me: null, first: true, hasOldWork: false, mayRegister: true })
    const { state, code } = await auth.register({ ...ADA, email: '  Ada@Example.com ' })
    expect(state.me).toMatchObject({ email: 'ada@example.com', role: 'admin', confirmed: false, mustProve: false })
    expect(readRecoveryCode(code)).not.toBeNull()
    await expect(auth.register(BOB)).rejects.toThrow('Sign out first')
    await auth.signOut()
    expect((await auth.register(BOB)).state.me).toMatchObject({ role: 'user' })
    await auth.signOut()
    await expect(auth.register({ email: 'ADA@example.com', password: OTHER })).rejects.toThrow('already an account')
    await expect(auth.register({ email: 'no email', password: OTHER })).rejects.toThrow('full email')
    await expect(auth.register({ email: 'c@example.com', password: 'password1234' })).rejects.toThrow('first passwords')
  })

  it('leave no password, code, key or email readable on the disk or in the log', async () => {
    const bench = await two()
    const { auth, log, adaCode } = bench
    await auth.signIn(ADA)
    const next = 'quiet harbour violin 7'
    await auth.changePassword({ password: PASSWORD, next })
    await auth.signOut()
    await expect(auth.signIn({ email: 'typo-secret@example.com', password: 'my bank password' })).rejects.toThrow()
    await log.settled()
    const disk = await everything()
    const said = JSON.stringify(log.all())
    for (const secret of [PASSWORD, OTHER, next, 'my bank password', adaCode, adaCode.replaceAll('-', ''), 'typo-secret', 'ada@example.com', 'bob@example.com']) {
      expect(disk).not.toContain(secret)
      expect(disk).not.toContain(Buffer.from(secret).toString('base64').replace(/=+$/, ''))
      expect(said).not.toContain(secret)
    }
  })

  it('answer the window without a hash, a salt or a lock', async () => {
    const { auth } = await two()
    const answers = [await auth.state(), await auth.signIn(ADA), await auth.overview(), auth.activity()]
    expect(JSON.stringify(answers)).not.toMatch(/argon2|"hash"|"salt"|"locks"|"stamp"|"tag"|"key"/)
  })

  it('sign in after a restart, with the same key', async () => {
    const first = await start()
    await first.auth.register(ADA)
    const sealed = first.entry().seal.closeText('My diary', 'x')
    await first.auth.signOut()
    expect(() => first.entry().seal.openText(sealed, 'x')).toThrow(SealError)
    const later = await start()
    expect((await later.auth.state()).me).toBeNull()
    await later.auth.signIn({ ...ADA, email: 'ADA@example.com' })
    expect(later.entry().seal.openText(sealed, 'x')).toBe('My diary')
  })

  it('keep every account’s work from the others', async () => {
    const { auth, entry, ada, bob } = await two()
    await auth.signIn(ADA)
    const sealed = entry().seal.closeText('My diary', 'x')
    const mine = entry().folder
    await auth.signOut()
    await auth.signIn(BOB)
    expect(entry().folder).not.toBe(mine)
    expect([mine, entry().folder]).toEqual([join(root, 'accounts', ada, 'home'), join(root, 'accounts', bob, 'home')])
    expect(() => entry().seal.openText(sealed, 'x')).toThrow(SealError)
    expect(auth.activity().every(({ account }) => account === bob)).toBe(true)
  })

  it('still open when one of the two account files is gone', async () => {
    const { ada } = await two()
    const [first = ''] = await accountFiles(ada)
    await rm(first)
    const { auth } = await start()
    expect((await auth.signIn(ADA)).me?.role).toBe('admin')
    expect((await stat(first)).size).toBeGreaterThan(0)
  })

  it('change the password only with the old one, and keep the work', async () => {
    const { auth, entry } = await start()
    await auth.register(ADA)
    const sealed = entry().seal.closeText('My diary', 'x')
    await expect(auth.changePassword({ password: OTHER, next: 'quiet harbour violin' })).rejects.toThrow('isn’t right')
    await expect(auth.changePassword({ password: PASSWORD, next: 'qwerty' })).rejects.toThrow('at least 12')
    await expect(auth.changePassword({ password: PASSWORD, next: PASSWORD })).rejects.toThrow('you have now')
    await auth.changePassword({ password: PASSWORD, next: 'quiet harbour violin' })
    await auth.signOut()
    await expect(auth.signIn(ADA)).rejects.toThrow('don’t match')
    await auth.signIn({ ...ADA, password: 'quiet harbour violin' })
    expect(entry().seal.openText(sealed, 'x')).toBe('My diary')
  })

  it('get deleted with everything in them, but never the only administrator', async () => {
    const { auth, approve, ada, bob, startAfresh } = await two()
    await auth.signIn(ADA)
    await expect(auth.deleteMine(PASSWORD)).rejects.toThrow('only administrator')
    await auth.signOut()
    await auth.signIn(BOB)
    await expect(auth.deleteMine(PASSWORD)).rejects.toThrow('isn’t right')
    approve.mockResolvedValueOnce(false)
    expect(await auth.deleteMine(OTHER)).toBe(false)
    expect((await auth.state()).me).not.toBeNull()
    startAfresh.mockClear()
    expect(await auth.deleteMine(OTHER)).toBe(true)
    expect(startAfresh).toHaveBeenCalledTimes(1)
    expect(await readdir(join(root, 'accounts'))).toEqual([ada])
    expect(await readdir(join(root, 'security', 'accounts'))).toEqual([`${ada}.json`])
    await expect(auth.signIn(BOB)).rejects.toThrow('don’t match')
    expect(bob).not.toBe(ada)
  })
})

describe('guessing', () => {
  const guess = (auth: Auth, email = ADA.email): Promise<unknown> => auth.signIn({ email, password: 'not the password' })

  it('gets slower after five tries, also across a restart, and even the right password waits', async () => {
    const { auth } = await two()
    for (let turn = 0; turn < 4; turn++) await expect(guess(auth)).rejects.toThrow(/account on this computer\.$/)
    await expect(guess(auth)).rejects.toThrow('Wait 30 seconds')
    await expect(auth.signIn(ADA)).rejects.toThrow('Too many wrong tries')
    expect(running?.log.all().filter(({ type }) => type === 'sign-in-failed')).toHaveLength(5)
    const again = await start()
    await expect(again.auth.signIn(ADA)).rejects.toThrow('Too many wrong tries')
    clock += 31_000
    await expect(guess(again.auth)).rejects.toThrow('Wait 60 seconds')
    for (const wait of ['2 minutes', '4 minutes', '8 minutes', '15 minutes', '15 minutes']) {
      clock += 16 * 60_000
      await expect(guess(again.auth)).rejects.toThrow(`Wait ${wait}`)
    }
    // Somebody else isn't held up by it.
    await again.auth.signIn(BOB)
    await again.auth.signOut()
    clock += 16 * 60_000
    await again.auth.signIn(ADA)
    expect(types(again)).toEqual(expect.arrayContaining(['sign-in-failed', 'locked-out', 'signed-in-after-failures']))
  })

  it('can’t be sped up by trying many at once', async () => {
    const { auth } = await two()
    const verify = vi.spyOn(keys, 'verify')
    const answers = await Promise.allSettled(Array.from({ length: 40 }, () => guess(auth)))
    expect(answers.every(({ status }) => status === 'rejected')).toBe(true)
    expect(verify).toHaveBeenCalledTimes(5)
    verify.mockRestore()
  })

  it('isn’t reset by trying hundreds of other emails in between', async () => {
    const { auth } = await start()
    await auth.register(ADA)
    await auth.signOut()
    for (let turn = 0; turn < 5; turn++) await expect(auth.signIn({ ...ADA, password: `wrong ${turn}` })).rejects.toThrow()
    for (let turn = 0; turn < 230; turn++) await expect(auth.signIn({ email: `nobody${turn}@example.com`, password: 'wrong' })).rejects.toThrow()
    await expect(auth.signIn(ADA)).rejects.toThrow('Too many wrong tries')
  })
  it('does the same work for a wrong password as for an unknown email, and half of it for the right one', async () => {
    const { auth } = await two()
    const open = vi.spyOn(keys, 'openWithPassword')
    const verify = vi.spyOn(keys, 'verify')
    await auth.signIn(ADA)
    expect([open.mock.calls.length, verify.mock.calls.length]).toEqual([1, 0])
    await auth.signOut()
    await guess(auth, ADA.email).catch(() => undefined)
    expect([open.mock.calls.length, verify.mock.calls.length]).toEqual([2, 1])
    open.mockRestore()
    verify.mockRestore()
    // The slow part is counted in time, with a cost that can be measured.
    const real = createKeys({ memory: 16_384, rounds: 2 })
    const hash = await real.hash('pw')
    const lock = await real.lockWithPassword(newKey(), 'x', 'pw')
    const time = async (work: () => Promise<unknown>): Promise<number> => {
      const runs: number[] = []
      for (let turn = 0; turn < 5; turn++) {
        const from = performance.now()
        await work()
        runs.push(performance.now() - from)
      }
      return Math.min(...runs)
    }
    const known = await time(async () => [await real.openWithPassword(lock, 'x', 'no'), await real.verify('no', hash)])
    const unknown = await time(() => real.pretend('no'))
    expect(unknown / known).toBeGreaterThan(0.6)
    expect(unknown / known).toBeLessThan(1.6)
  })
  it('can’t find out which emails have an account', async () => {
    const { auth } = await two()
    const pretend = vi.spyOn(keys, 'pretend')
    const say = async (email: string): Promise<string[]> => {
      const said: string[] = []
      for (let turn = 0; turn < 6; turn++) said.push(await guess(auth, email).then(() => 'in', (error: Error) => error.message))
      return said
    }
    expect(await say('nobody@example.com')).toEqual(await say(ADA.email))
    // The same work is done, so the time says nothing either.
    expect(pretend).toHaveBeenCalledTimes(5)
    pretend.mockRestore()
  })

  it('is just as slow for recovery codes and for confirming a password', async () => {
    const { auth, adaCode } = await two()
    for (let turn = 0; turn < 5; turn++) await expect(auth.recover({ email: ADA.email, code: newRecoveryCode(), password: OTHER })).rejects.toThrow('don’t belong together')
    await expect(auth.recover({ email: ADA.email, code: adaCode, password: OTHER })).rejects.toThrow('Too many')
    // Signing in isn't held up by that.
    await auth.signIn(ADA)
    for (let turn = 0; turn < 5; turn++) await expect(auth.renewCode('wrong')).rejects.toThrow('isn’t right')
    await expect(auth.renewCode(PASSWORD)).rejects.toThrow('Too many')
  })
})

describe('sessions', () => {
  it('end when nobody is there, after the window saved', async () => {
    const bench = await start()
    await bench.auth.register(ADA)
    const { seal } = bench.entry()
    await bench.auth.tick(30 * 60 - 1)
    expect((await bench.auth.state()).me).not.toBeNull()
    bench.flush.mockImplementation(async () => {
      // Still open while the last changes come in.
      expect(bench.closed).not.toHaveBeenCalled()
      seal.closeText('last words', 'x')
    })
    await bench.auth.tick(30 * 60)
    expect(bench.flush).toHaveBeenCalledTimes(1)
    expect(bench.closed).toHaveBeenCalledTimes(1)
    expect(bench.startAfresh).toHaveBeenCalledTimes(1)
    expect((await bench.auth.state()).me).toBeNull()
    expect(() => seal.closeText('x', 'x')).toThrow(SealError)
    expect(types(bench)[0]).toBe('expired')
  })
  it('end after a day in any case', async () => {
    const { auth } = await start()
    await auth.register(ADA)
    for (let minutes = 0; minutes < SESSION_HOURS * 60 - 1; minutes++) {
      clock += HOUR / 60
      await auth.tick(0)
    }
    clock += HOUR / 60 - 1
    await auth.tick(0)
    expect((await auth.state()).me).not.toBeNull()
    clock += 1
    await auth.tick(0)
    expect((await auth.state()).me).toBeNull()
  })
  it('end when the computer slept too long, though waking it counts as somebody being there', async () => {
    const { auth } = await start()
    await auth.register(ADA)
    clock += 29 * 60_000
    await auth.tick(0)
    expect((await auth.state()).me).not.toBeNull()
    clock += 31 * 60_000
    await auth.tick(0)
    expect((await auth.state()).me).toBeNull()
  })
  it('that ran out during the last question delete nothing', async () => {
    const bench = await start()
    await bench.auth.register(ADA)
    bench.approve.mockImplementation(async () => {
      await bench.auth.signOut()
      return true
    })
    await expect(bench.auth.deleteMine(PASSWORD)).rejects.toThrow('nothing was deleted')
    expect(types(bench)).not.toContain('removed')
    expect((await bench.auth.signIn(ADA)).me).not.toBeNull()
  })
  it('don’t survive JAY, and nothing private answers without one', async () => {
    await (await start()).auth.register(ADA)
    const { auth } = await start()
    expect((await auth.state()).me).toBeNull()
    for (const call of [() => auth.changePassword({ password: PASSWORD, next: OTHER }), () => auth.renewCode(PASSWORD), () => auth.deleteMine(PASSWORD), auth.overview, auth.see, () => auth.allowAgain('x'), async () => auth.activity()]) {
      await expect(call()).rejects.toThrow('Sign in first')
    }
  })
})

describe('recovery', () => {
  it('brings the work back with a new password, and the used code is worthless', async () => {
    const { auth, entry, adaCode } = await two()
    await auth.signIn(ADA)
    const sealed = entry().seal.closeText('My diary', 'x')
    await auth.signOut()
    const { state, code } = await auth.recover({ email: ADA.email, code: adaCode.toLowerCase(), password: 'quiet harbour violin' })
    expect(state.me).toMatchObject({ role: 'admin', email: ADA.email })
    expect(entry().seal.openText(sealed, 'x')).toBe('My diary')
    await auth.signOut()
    await expect(auth.signIn(ADA)).rejects.toThrow('don’t match')
    await expect(auth.recover({ email: ADA.email, code: adaCode, password: OTHER })).rejects.toThrow('don’t belong together')
    await auth.recover({ email: ADA.email, code, password: 'another good phrase' })
  })
  it('refuses somebody else’s code, and a renewed one', async () => {
    const { auth, adaCode } = await two()
    await expect(auth.recover({ email: BOB.email, code: adaCode, password: 'quiet harbour violin' })).rejects.toThrow('don’t belong together')
    await expect(auth.recover({ email: 'nobody@example.com', code: adaCode, password: 'quiet harbour violin' })).rejects.toThrow('don’t belong together')
    await auth.signIn(ADA)
    await auth.renewCode(PASSWORD)
    await auth.signOut()
    await expect(auth.recover({ email: ADA.email, code: adaCode, password: 'quiet harbour violin' })).rejects.toThrow('don’t belong together')
  })
  it('of an administrator works after the computer lost its own key, with the code', async () => {
    const { adaCode } = await two()
    const moved = await start(store('a new computer'))
    expect(types(moved)).toEqual(expect.arrayContaining(['key-lost', 'log-lost']))
    // The settings can't be trusted either, so the careful ones hold.
    expect((await moved.auth.state()).mayRegister).toBe(false)
    const state = await moved.auth.signIn(ADA)
    expect(state.me).toMatchObject({ email: ADA.email, role: 'user', mustProve: true })
    await expect(moved.auth.overview()).rejects.toThrow('Only an administrator')
    await expect(moved.auth.prove(newRecoveryCode())).rejects.toThrow('isn’t the recovery code')
    expect((await moved.auth.prove(adaCode)).me).toMatchObject({ role: 'admin', mustProve: false })
    expect((await moved.auth.overview()).accounts).toHaveLength(2)
  })
})

describe('administrators', () => {
  it('are the only ones who can do any of this, and a refusal is recorded', async () => {
    const bench = await two()
    const { auth, ada, bob } = bench
    await auth.signIn(BOB)
    const policy = { registration: false, idleMinutes: 5 }
    for (const call of [
      auth.overview, auth.see, () => auth.setRole({ id: bob, role: 'admin', password: OTHER }), () => auth.setRole({ id: ada, role: 'user', password: OTHER }),
      () => auth.removeAccount({ id: ada, password: OTHER }), () => auth.allowAgain(ada), () => auth.setPolicy({ policy, password: OTHER })
    ]) await expect(call()).rejects.toThrow('Only an administrator')
    await expect(auth.prove(newRecoveryCode())).rejects.toThrow('isn’t needed')
    expect(types(bench)).toContain('not-allowed')
    expect((await auth.state()).me?.role).toBe('user')
  })
  it('can’t be made in a text editor', async () => {
    const { bob } = await two()
    await edit(bob, (account) => (account['role'] = 'admin'))
    const bench = await start()
    expect(types(bench)).toContain('altered')
    const state = await bench.auth.signIn(BOB)
    expect(state.me).toMatchObject({ role: 'user', mustProve: false })
    await expect(bench.auth.overview()).rejects.toThrow('Only an administrator')
    // Signing in must not make the change good.
    await bench.auth.signOut()
    expect((await (await start()).auth.signIn(BOB)).me?.role).toBe('user')
  })
  it('can’t be made by copying the administrator’s stamp, or by swapping the password', async () => {
    const { ada, bob } = await two()
    const [file = ''] = await accountFiles(ada)
    const admin = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    await edit(bob, (account) => Object.assign(account, { role: 'admin', stamp: admin['stamp'] }))
    const [own = ''] = await accountFiles(bob)
    const { hash } = JSON.parse(await readFile(own, 'utf8')) as Record<string, unknown>
    // With Bob's hash in Ada's file, Bob's password passes the check but still doesn't open the key.
    await edit(ada, (account) => (account['hash'] = hash))
    const { auth } = await start()
    expect((await auth.signIn(BOB)).me?.role).toBe('user')
    await auth.signOut()
    await expect(auth.signIn({ email: ADA.email, password: OTHER })).rejects.toThrow('no longer opens it')
    expect((await auth.state()).me).toBeNull()
  })
  it('lose the role when somebody swaps their password and key in the file', async () => {
    const bench = await start()
    await bench.auth.register(ADA)
    await bench.auth.signOut()
    await bench.auth.register(BOB)
    await bench.auth.signOut()
    const read = async (id: string) => JSON.parse(await readFile(join(root, 'accounts', id, 'account.json'), 'utf8')) as Record<string, unknown>
    const ids = await readdir(join(root, 'accounts'))
    const all = await Promise.all(ids.map(read))
    const ada = all.find(({ role }) => role === 'admin')
    const bob = all.find(({ role }) => role === 'user')
    const swapped = JSON.stringify({ ...ada, hash: bob?.['hash'], locks: bob?.['locks'] })
    for (const path of [join(root, 'accounts', String(ada?.['id']), 'account.json'), join(root, 'security', 'accounts', `${String(ada?.['id'])}.json`)]) await writeFile(path, swapped)
    const again = await start()
    expect(types(again)).toContain('altered')
    await expect(again.auth.signIn({ ...ADA, password: BOB.password })).rejects.toThrow()
    await expect(again.auth.overview()).rejects.toThrow()
  })
  it('stay administrators when their file has the stamp of the first version, once', async () => {
    const bench = await start()
    await bench.auth.register(ADA)
    const device = createJsonFile(join(root, 'security', 'device.json'))
    const { seal } = await openDevice(device, NO_STORE, false)
    const [id = ''] = await readdir(join(root, 'accounts'))
    const paths = [join(root, 'accounts', id, 'account.json'), join(root, 'security', 'accounts', `${id}.json`)]
    const account = JSON.parse(await readFile(paths[0] ?? '', 'utf8')) as Record<string, unknown>
    const old = JSON.stringify({ ...account, stamp: seal.print(['account', id, 'admin', account['tag'], ''].join('|')) })
    for (const path of paths) await writeFile(path, old)
    const state = join(root, 'security', 'state.json')
    await writeFile(state, JSON.stringify({ policy: { registration: true, idleMinutes: 30, stamp: seal.print('policy|true|30') }, tries: {} }))
    expect((await (await start()).auth.signIn(ADA)).me).toMatchObject({ role: 'admin', mustProve: false })
    // Afterwards such a stamp is worth nothing.
    for (const path of paths) await writeFile(path, old)
    expect((await (await start()).auth.signIn(ADA)).me).toMatchObject({ role: 'user' })
  })
  it('need their password again, change roles, and can’t change their own', async () => {
    const bench = await two()
    const { auth, ada, bob } = bench
    await auth.signIn(ADA)
    await expect(auth.setRole({ id: bob, role: 'admin', password: 'wrong' })).rejects.toThrow('isn’t right')
    await expect(auth.setRole({ id: ada, role: 'user', password: PASSWORD })).rejects.toThrow('Another administrator')
    const { accounts, events } = await auth.setRole({ id: bob, role: 'admin', password: PASSWORD })
    expect(accounts.map(({ role }) => role)).toEqual(['admin', 'admin'])
    expect(events[0]).toMatchObject({ type: 'role-changed', account: bob, by: ada, email: BOB.email, byEmail: ADA.email, detail: 'Now an administrator' })
    await auth.signOut()
    const later = await start()
    expect((await later.auth.signIn(BOB)).me?.role).toBe('admin')
    await later.auth.setRole({ id: ada, role: 'user', password: OTHER })
    await later.auth.signOut()
    expect((await later.auth.signIn(ADA)).me?.role).toBe('user')
  })
  it('delete an account only after the password and the system’s question', async () => {
    const { auth, approve, ada, bob } = await two()
    await auth.signIn(ADA)
    await expect(auth.removeAccount({ id: ada, password: PASSWORD })).rejects.toThrow('in Settings')
    await expect(auth.removeAccount({ id: bob, password: OTHER })).rejects.toThrow('isn’t right')
    expect(approve).not.toHaveBeenCalled()
    approve.mockResolvedValueOnce(false)
    expect((await auth.removeAccount({ id: bob, password: PASSWORD })).accounts).toHaveLength(2)
    expect((await auth.removeAccount({ id: bob, password: PASSWORD })).accounts).toHaveLength(1)
    expect(await readdir(join(root, 'accounts'))).toEqual([ada])
  })
  it('end a pause, switch off new accounts, and set when JAY signs out', async () => {
    const { auth, ada, bob } = await two()
    for (let turn = 0; turn < 5; turn++) await expect(auth.signIn({ ...BOB, password: 'wrong' })).rejects.toThrow()
    await auth.signIn(ADA)
    expect((await auth.overview()).accounts.find(({ id }) => id === bob)?.pausedUntil).toBe(clock + 30_000)
    expect((await auth.allowAgain(bob)).accounts.find(({ id }) => id === bob)?.pausedUntil).toBeNull()
    await auth.setPolicy({ policy: { registration: false, idleMinutes: 5 }, password: PASSWORD })
    await auth.tick(5 * 60)
    expect((await auth.state()).me).toBeNull()
    await auth.signIn(BOB)
    await auth.signOut()
    await expect(auth.register({ email: 'c@example.com', password: OTHER })).rejects.toThrow('switched off')
    // Changing that in a file only makes it stricter.
    const file = join(root, 'security', 'state.json')
    await writeFile(file, (await readFile(file, 'utf8')).replace('"registration": false', '"registration": true'))
    const later = await start()
    expect((await later.auth.state()).mayRegister).toBe(false)
    await later.auth.signIn(ADA)
    expect((await later.auth.overview()).policy).toEqual({ registration: false, idleMinutes: 15 })
    expect(ada).not.toBe(bob)
  })
})

describe('the security log', () => {
  it('survives a restart sealed, and says when somebody touched it', async () => {
    const { log } = await two()
    await log.settled()
    const file = join(root, 'security', 'log.json')
    expect((await readFile(file)).toString('latin1')).not.toMatch(/signed-in|created/)
    expect(types(await start())).toEqual(log.all().map(({ type }) => type))
    const content = await readFile(file)
    content[40] = (content[40] ?? 0) ^ 1
    await writeFile(file, content)
    expect(types(await start())).toEqual(['log-lost'])
    await rm(file)
    expect(types(await start())).toEqual(['log-lost'])
  })
  it('stays small, keeps alerts longest, and can’t be flushed by repeating something', async () => {
    const log = await createSecurityLog({ read: async () => null, write: async () => undefined }, () => clock, true)
    log.add('locked-out')
    for (let turn = 0; turn < 50; turn++) log.add('sign-in-unknown')
    expect(log.all()).toHaveLength(2)
    for (let turn = 0; turn < 2500; turn++) {
      clock += 60_000
      log.add('sign-in-unknown')
    }
    expect(log.all()).toHaveLength(2000)
    expect(log.all().at(-1)?.type).toBe('locked-out')
  })
})

describe('the computer’s own key', () => {
  it('goes to the credential store, or into a private file without one, and moves over later', async () => {
    const file = createJsonFile(join(root, 'security', 'device.json'))
    const plain = await openDevice(file, NO_STORE, true)
    expect(plain).toMatchObject({ inSystem: false, lost: false })
    const print = plain.seal.print('x')
    if (process.platform !== 'win32') expect((await stat(join(root, 'security', 'device.json'))).mode & 0o777).toBe(0o600)
    const secure = await openDevice(file, store('this computer'), false)
    expect(secure).toMatchObject({ inSystem: true, lost: false })
    expect(secure.seal.print('x')).toBe(print)
    expect(await file.read()).toMatchObject({ in: 'system' })
    expect(await openDevice(file, store('another'), false)).toMatchObject({ lost: true })
  })
  it('isn’t replaced because the credential store was locked for a moment', async () => {
    const file = createJsonFile(join(root, 'security', 'device.json'))
    const print = (await openDevice(file, store('this computer'), true)).seal.print('x')
    let isLocked = true
    const cipher = { ...store('this computer'), open: async (sealed: Buffer) => { if (isLocked) throw new Error('locked'); return store('this computer').open(sealed) } }
    const retry = vi.fn(async () => { isLocked = retry.mock.calls.length < 2; return true })
    const device = await openDevice(file, cipher, false, retry)
    expect(retry).toHaveBeenCalledTimes(2)
    expect(device.lost).toBe(false)
    expect(device.seal.print('x')).toBe(print)
  })
})

describe('work from before there were accounts', () => {
  it('goes to the first account whole, and is unreadable afterwards', async () => {
    const files: Record<string, string> = {
      'settings.json': '{"userName":"Marigold"}', 'credentials.json': '{"anthropic":"c2VhbGVk"}', 'forge/machines.json': '{"machines":["Marigold printer"]}',
      'library/memories.json': '[{"id":"m1","text":"Marigold likes tea","createdAt":1}]', 'voice/voices.json': 'a shared voice'
    }
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(root, name, '..'), { recursive: true })
      await writeFile(join(root, name), text)
    }
    const { auth, entry } = await start()
    expect(await auth.state()).toMatchObject({ first: true, hasOldWork: true })
    await auth.register(ADA)
    const { folder, seal } = entry()
    const safe = createSafe(folder, seal)
    await sealFolder(folder, safe)
    expect(await everything()).not.toContain('Marigold')
    for (const name of ['settings.json', 'credentials.json', 'forge/machines.json']) expect((await safe.read(join(folder, name))).toString()).toBe(files[name])
    const library = await createLibraryStore(join(folder, 'library'), safe)
    expect(library.load().library.memories).toMatchObject([{ text: 'Marigold likes tea' }])
    library.close()
    expect(await everything()).not.toContain('Marigold')
    // Voices are for everyone here, and there is nothing private in them.
    expect(await readFile(join(root, 'voice/voices.json'), 'utf8')).toBe('a shared voice')
    await auth.signOut()
    await auth.register(BOB)
    expect(await readdir(entry().folder)).toEqual([])
  })
})

describe('what the window may send', () => {
  it('is checked, and an error never repeats a password', () => {
    expect(parseEntrance({ ...ADA, role: 'admin' })).toEqual({ ...ADA, remember: false })
    const secret = 'secret '.repeat(200)
    for (const run of [
      () => parseEntrance(null), () => parseEntrance({ email: 1, password: 'x' }), () => parseEntrance({ email: 'a@b.cd', password: secret }), () => parseEntrance({ email: secret, password: 'x' }),
      () => parseNewPassword({ password: secret, next: 'x' }), () => parseRole({ id: '../../etc', role: 'admin', password: 'secret' }), () => parseRole({ id: 'a'.repeat(36), role: 'owner', password: 'secret' }),
      () => parsePolicy({ policy: { registration: true, idleMinutes: 9999 }, password: 'secret' }), () => parsePolicy({ policy: { registration: 'yes', idleMinutes: 5 }, password: 'secret' })
    ]) {
      expect(run).toThrow(TypeError)
      expect(run).not.toThrow(/secret/)
    }
  })
})
