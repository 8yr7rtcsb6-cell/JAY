import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import {
  cleanEmail, EVENTS, isEmail, PASSWORD, passwordProblem, SESSION_HOURS, type AuthState, type Check, type EventType, type NamedEvent, type Policy, type Role, type SecurityOverview
} from '@shared/security'
import type { Device } from './device'
import { newKey, newRecoveryCode, type Keys } from './keys'
import type { SecurityLog } from './log'
import { newAccountId, type Account, type Registry } from './registry'
import { hasOldWork, moveOldWork } from './safe'
import { createSeal, type Seal } from './seal'

/** Without the first page around it, see `account/portal.ts`. */
export type LocalState = Omit<AuthState, 'door'>

/** A reason the user should read. */
export class AuthError extends Error {
  override readonly name = 'AuthError'
  constructor(message: string, /** The password or code was wrong, and nothing else. */ readonly isWrong = false) {
    super(message)
  }
}

const MOST_ACCOUNTS = 20
/** So many wrong tries are free. Then each one makes the next wait twice as long. */
const FREE_TRIES = 5
const FIRST_WAIT_MS = 30_000
const LONGEST_WAIT_MS = 15 * 60_000
const FORGIVEN_MS = 24 * 60 * 60_000
const SESSION_MS = SESSION_HOURS * 60 * 60_000
/** How long the window gets to save its last changes. */
const FLUSH_MS = 3000

export interface Home {
  /** Ends everything that runs and lets go of the files. */
  close: () => Promise<void>
}

/** What a signed-in account hands to the rest of JAY. */
export interface Entry {
  id: string
  email: string
  folder: string
  seal: Seal
  locks: () => Account['locks']
  isAdmin: () => boolean
}

interface Dependencies {
  root: string
  registry: Registry
  device: Device
  log: SecurityLog
  keys: Keys
  now: () => number
  /** Starts everything that belongs to this account. */
  open: (entry: Entry) => Promise<Home>
  /** Asks the window to save, and resolves once it did. */
  flush: () => Promise<void>
  /** The window starts over, so nothing stays in its memory. */
  startAfresh: () => void
  /** A dialog of the operating system. */
  approve: (question: { title: string; detail: string; yes: string }) => Promise<boolean>
  checks: () => Promise<Check[]>
}

export interface NewCode {
  state: LocalState
  /** Shown once and stored nowhere. */
  code: string
}

export interface Auth {
  state: () => Promise<LocalState>
  /** Only for the main process, never for the window: whether this computer knows the email. */
  has: (email: string) => boolean
  /** With `code`, that becomes the recovery code. It has to be one of `newRecoveryCode`. */
  register: (input: { email: string; password: string; code?: string }) => Promise<NewCode>
  signIn: (input: { email: string; password: string }) => Promise<LocalState>
  recover: (input: { email: string; code: string; password: string; next?: string }) => Promise<NewCode>
  signOut: () => Promise<void>
  /** Ends the session when it has lasted long enough. `idleSeconds` is how long nobody touched the computer. */
  tick: (idleSeconds: number) => Promise<void>
  changePassword: (input: { password: string; next: string }) => Promise<LocalState>
  renewCode: (password: string, code?: string) => Promise<NewCode>
  prove: (code: string) => Promise<LocalState>
  activity: () => NamedEvent[]
  /** Deletes the account of whoever is signed in, with everything in it. False when they said no. */
  deleteMine: (password: string) => Promise<boolean>
  /** Their online account has the same email, and that one was confirmed. */
  confirmEmail: (email: string) => Promise<void>
  note: (type: EventType, detail?: string) => void
  overview: () => Promise<SecurityOverview>
  setRole: (input: { id: string; role: Role; password: string }) => Promise<SecurityOverview>
  removeAccount: (input: { id: string; password: string }) => Promise<SecurityOverview>
  allowAgain: (id: string) => Promise<SecurityOverview>
  setPolicy: (input: { policy: Policy; password: string }) => Promise<SecurityOverview>
  see: () => Promise<SecurityOverview>
}

interface Session {
  id: string
  account: string
  since: number
  until: number
  seal: Seal
  key: Buffer
  home: Home
}

const WRONG = 'That email and password don’t match an account on this computer.'

export function createAuth({ root, registry, device, log, keys, now, open, flush, startAfresh, approve, checks }: Dependencies): Auth {
  let session: Session | null = null
  /** When `tick` last ran. It doesn't while the computer sleeps. */
  let lastTick = now()
  /** One at a time, so nobody can try many passwords at once. */
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run)
    queue = next.catch(() => undefined)
    return next
  }

  const admins = (): Account[] => registry.all().filter((account) => registry.roleOf(account) === 'admin')
  const mine = (): { session: Session; account: Account } => {
    const account = session && registry.get(session.account)
    if (!session || !account) throw new AuthError('Sign in first.')
    return { session, account }
  }
  /** Asked again for every action, never remembered. */
  const admin = (what: string): Account => {
    const { account } = mine()
    if (registry.roleOf(account) !== 'admin') {
      log.add('not-allowed', { account: account.id, detail: what })
      throw new AuthError('Only an administrator can do this.')
    }
    return account
  }

  if (device.lost) log.add('key-lost')
  else for (const account of registry.all()) if (registry.isAltered(account)) log.add('altered', { account: account.id })

  const state = async (): Promise<LocalState> => {
    const account = session && registry.get(session.account)
    const accounts = registry.all()
    return {
      me: account
        ? { id: account.id, email: registry.emailOf(account) ?? '', role: registry.roleOf(account), confirmed: account.confirmedAt !== null, mustProve: account.role === 'admin' && registry.isAltered(account) && admins().length === 0 }
        : null,
      first: accounts.length === 0,
      hasOldWork: accounts.length === 0 && (await hasOldWork(root)),
      mayRegister: accounts.length === 0 || (registry.policy().registration && accounts.length < MOST_ACCOUNTS)
    }
  }

  /** The email itself isn't written to the disk here either. */
  const counterOf = (kind: 'password' | 'code', email: string): string => device.seal.print(`tries|${kind}|${cleanEmail(email)}`)
  const waitText = (ms: number): string => (ms > 90_000 ? `${Math.ceil(ms / 60_000)} minutes` : `${Math.ceil(ms / 1000)} seconds`)

  /**
   * Counts a try before it is checked, so ending JAY in the middle doesn't make it free. The same for
   * emails without an account, or the answer would tell which ones have one.
   */
  const guess = async <T>(counter: string, account: Account | null, check: () => Promise<T | null>, wrong: EventType, message: string): Promise<{ value: T; failures: number }> => {
    const before = registry.tries(counter)
    if (before.until > now()) throw new AuthError(`Too many wrong tries. Wait ${waitText(before.until - now())}, then try again.`)
    const count = (now() - before.at > FORGIVEN_MS ? 0 : before.count) + 1
    const pause = count < FREE_TRIES ? 0 : Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - FREE_TRIES))
    await registry.setTries(counter, { count, until: pause ? now() + pause : 0, at: now(), known: account !== null })
    const value = await check()
    if (value !== null) {
      await registry.setTries(counter, null)
      return { value, failures: count - 1 }
    }
    log.add(wrong, { account: account?.id ?? null })
    if (count === FREE_TRIES) log.add('locked-out', { account: account?.id ?? null })
    throw new AuthError(pause ? `${message} Wait ${waitText(pause)} before the next try.` : message, true)
  }

  const start = async (account: Account, key: Buffer): Promise<void> => {
    const seal = createSeal(key)
    const id = account.id
    const folder = registry.homeOf(id)
    try {
      if (registry.roleOf(account) === 'admin' && (await hasOldWork(root))) {
        await moveOldWork(root, folder)
        log.add('work-moved', { account: id })
      }
      await mkdir(folder, { recursive: true, mode: 0o700 })
      const entry: Entry = {
        id, folder, seal,
        email: registry.emailOf(account) ?? '',
        locks: () => mine().account.locks,
        isAdmin: () => admins().some((entryOf) => entryOf.id === id)
      }
      const home = await open(entry)
      session = { id: randomUUID(), account: id, since: now(), until: now() + SESSION_MS, seal, key, home }
    } catch (error) {
      seal.forget()
      key.fill(0)
      throw error
    }
  }

  /** `wait` gives the window a moment to save. It has done so already when it asked for this itself. */
  const end = async (type: 'signed-out' | 'expired', wait: boolean, then: () => Promise<void> = async () => undefined): Promise<void> => {
    const ending = session
    if (!ending) return
    if (wait) await Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, FLUSH_MS))])
    session = null
    try {
      await ending.home.close()
    } finally {
      ending.seal.forget()
      ending.key.fill(0)
      log.add(type, { account: ending.account })
      await then().finally(startAfresh)
    }
  }

  const checkNew = (password: string, email: string): void => {
    const problem = passwordProblem(password, email)
    if (problem) throw new AuthError(problem)
  }
  /** Asks for the password once more, whoever sits there now. */
  const confirm = async (account: Account, password: string): Promise<void> => {
    if (password.length > PASSWORD.max * 4) throw new AuthError('That password isn’t right.')
    const counter = counterOf('password', registry.emailOf(account) ?? account.id)
    await guess(counter, account, async () => ((await keys.verify(password, account.hash)) ? true : null), 'confirmation-failed', 'That password isn’t right.')
  }
  const signedIn = async (account: Account, email: string): Promise<Account> => {
    // The computer's key is new, so what it had sealed is made again. A role isn't: an administrator proves that.
    const isLost = registry.isAltered(account)
    return registry.change(account.id, {
      lastSignIn: now(),
      ...(registry.emailOf(account) === null ? { email } : {}),
      ...(isLost && account.role === 'user' ? { role: 'user' as const, confirmedAt: null } : {})
    })
  }

  const overview = async (): Promise<SecurityOverview> => {
    const { session: own, account } = mine()
    const nameOf = (id: string | null): string | null => {
      const found = id === null ? null : registry.get(id)
      return found ? registry.emailOf(found) : null
    }
    return {
      accounts: registry.all().map((entry) => {
        const email = registry.emailOf(entry)
        const { until } = registry.tries(counterOf('password', email ?? entry.id))
        return {
          id: entry.id, email: email ?? '', role: registry.roleOf(entry), createdAt: entry.createdAt, lastSignIn: entry.lastSignIn, confirmed: entry.confirmedAt !== null,
          pausedUntil: until > now() ? until : null, altered: registry.isAltered(entry)
        }
      }),
      session: { email: registry.emailOf(account) ?? '', since: own.since, until: own.until, idleMinutes: registry.policy().idleMinutes },
      events: log.all().map((event) => ({ ...event, email: nameOf(event.account), byEmail: nameOf(event.by) })),
      seenUntil: log.seenUntil(),
      checks: await checks(),
      policy: registry.policy()
    }
  }

  return {
    state,
    has: (email) => registry.find(email) !== null,

    register: ({ email, password, code = newRecoveryCode() }) =>
      inTurn(async () => {
        if (session) throw new AuthError('Sign out first.')
        const { first, mayRegister } = await state()
        if (!mayRegister) throw new AuthError('New accounts are switched off on this computer. Ask its administrator.')
        const address = cleanEmail(email)
        if (!isEmail(address)) throw new AuthError('That isn’t a full email address.')
        checkNew(password, address)
        if (registry.find(address)) throw new AuthError('There is already an account with this email here. Sign in instead.')
        const id = newAccountId()
        const key = newKey()
        const secrets = { hash: await keys.hash(password), locks: { password: await keys.lockWithPassword(key, id, password), recovery: keys.lockWithCode(key, id, code) } }
        const account = await registry.add(address, first ? 'admin' : 'user', secrets, id, now())
        log.add('created', { account: id })
        await start(account, key)
        await registry.change(id, { lastSignIn: now() })
        log.add('signed-in', { account: id })
        return { state: await state(), code }
      }),

    signIn: ({ email, password }) =>
      inTurn(async () => {
        if (session) return state()
        const account = registry.find(email)
        const { value: key, failures } = await guess(
          counterOf('password', email), account,
          async () => {
            if (!account) return keys.pretend(password).then(() => null)
            // The right password opens the lock, which proves it. The hash only has to tell a wrong one from a damaged file.
            const opened = await keys.openWithPassword(account.locks.password, account.id, password)
            if (opened) return opened
            if (!(await keys.verify(password, account.hash))) return null
            throw new AuthError('The files of this account were changed or damaged, so your password no longer opens it. Your recovery code may still do.')
          },
          account ? 'sign-in-failed' : 'sign-in-unknown', WRONG
        )
        if (!account) throw new AuthError(WRONG)
        await start(await signedIn(account, email), key)
        log.add(failures >= 3 ? 'signed-in-after-failures' : 'signed-in', { account: account.id, ...(failures >= 3 ? { detail: `${failures} wrong tries before` } : {}) })
        return state()
      }),

    recover: ({ email, code, password, next = newRecoveryCode() }) =>
      inTurn(async () => {
        if (session) throw new AuthError('Sign out first.')
        checkNew(password, email)
        const account = registry.find(email)
        const { value: key } = await guess(
          counterOf('code', email), account,
          async () => (account ? keys.openWithCode(account.locks.recovery, account.id, code) : null),
          'recovery-failed', 'That email and recovery code don’t belong together.'
        )
        if (!account) throw new AuthError(WRONG)
        // A used code is worthless afterwards.
        const { id } = account
        const known = await signedIn(account, email)
        const fresh = await registry.change(id, { hash: await keys.hash(password), locks: { password: await keys.lockWithPassword(key, id, password), recovery: keys.lockWithCode(key, id, next) } })
        await registry.setTries(counterOf('password', email), null)
        log.add('recovered', { account: known.id })
        await start(fresh, key)
        return { state: await state(), code: next }
      }),

    signOut: () => inTurn(() => end('signed-out', false)),
    tick: async (idleSeconds) => {
      const over = session
      const allowed = registry.policy().idleMinutes * 60
      // The key that wakes a computer also sets its idle time back to nothing, so the gap counts too.
      const asleep = over ? (now() - Math.max(lastTick, over.since)) / 1000 : 0
      lastTick = now()
      if (!over || (idleSeconds < allowed && asleep < allowed && now() < over.until)) return
      await inTurn(async () => {
        if (session === over) await end('expired', true)
      })
    },

    changePassword: ({ password, next }) =>
      inTurn(async () => {
        const { session: own, account } = mine()
        await confirm(account, password)
        checkNew(next, registry.emailOf(account) ?? '')
        if (password.normalize('NFKC') === next.normalize('NFKC')) throw new AuthError('That is the password you have now.')
        await registry.change(account.id, { hash: await keys.hash(next), locks: { ...account.locks, password: await keys.lockWithPassword(own.key, account.id, next) } })
        log.add('password-changed', { account: account.id })
        return state()
      }),
    renewCode: (password, code = newRecoveryCode()) =>
      inTurn(async () => {
        const { session: own, account } = mine()
        await confirm(account, password)
        await registry.change(account.id, { locks: { ...account.locks, recovery: keys.lockWithCode(own.key, account.id, code) } })
        log.add('code-renewed', { account: account.id })
        return { state: await state(), code }
      }),
    prove: (code) =>
      inTurn(async () => {
        const { account } = mine()
        // While there is a real administrator, only they can make another one.
        if (!(await state()).me?.mustProve) throw new AuthError('This isn’t needed.')
        await guess(counterOf('code', registry.emailOf(account) ?? account.id), account, async () => keys.openWithCode(account.locks.recovery, account.id, code), 'recovery-failed', 'That isn’t the recovery code of this account.')
        await registry.change(account.id, { role: 'admin' })
        log.add('admin-proved', { account: account.id })
        return state()
      }),

    activity: () => {
      const { account } = mine()
      const email = registry.emailOf(account)
      return log.all().filter((event) => event.account === account.id).map((event) => ({ ...event, email, byEmail: null }))
    },
    deleteMine: async (password) => {
      const { account, session: own } = mine()
      const isLast = registry.all().length === 1
      if (!isLast && admins().length === 1 && admins()[0]?.id === account.id) throw new AuthError('You are the only administrator. Make someone else one first.')
      await inTurn(() => confirm(account, password))
      const sure = await approve({
        title: 'Delete your account and everything in it?',
        detail: 'Your conversations, memories, projects, designs, models, machines, settings, API keys and backups on this computer go for good. Nobody can bring them back, not even an administrator.\n\nCopies you saved elsewhere stay, and so does your online account.',
        yes: 'Delete everything'
      })
      if (!sure) return false
      return inTurn(async () => {
        // The session can run out while the question is open.
        if (session !== own) throw new AuthError('You were signed out, so nothing was deleted. Sign in and try again.')
        await end('signed-out', false, () => registry.remove(account.id))
        log.add('removed', { account: account.id })
        return true
      })
    },
    confirmEmail: async (email) => {
      const { account } = mine()
      if (account.confirmedAt !== null || registry.isAltered(account) || cleanEmail(email) !== registry.emailOf(account)) return
      await registry.change(account.id, { confirmedAt: now() })
      log.add('confirmed', { account: account.id })
    },
    note: (type, detail = '') => log.add(type, { account: session?.account ?? null, detail }),

    overview: async () => {
      admin('See the security page')
      return overview()
    },
    setRole: ({ id, role, password }) =>
      inTurn(async () => {
        const by = admin(EVENTS['role-changed'][1])
        if (id === by.id) throw new AuthError('Another administrator has to change your role.')
        const account = registry.get(id)
        if (!account) throw new AuthError('This account isn’t there any more.')
        // Making it an administrator would also vouch for whatever was changed in its file.
        if (role === 'admin' && registry.isAltered(account)) throw new AuthError('This account’s file was changed outside JAY. They have to sign in once before you can make them an administrator.')
        await confirm(by, password)
        await registry.change(id, { role })
        log.add('role-changed', { account: id, by: by.id, detail: role === 'admin' ? 'Now an administrator' : 'Now a user' })
        return overview()
      }),
    removeAccount: async ({ id, password }) => {
      const by = admin(EVENTS['removed'][1])
      const account = registry.get(id)
      if (!account) throw new AuthError('This account isn’t there any more.')
      if (id === by.id) throw new AuthError('Delete your own account in Settings.')
      const email = registry.emailOf(account) ?? 'this account'
      await inTurn(() => confirm(by, password))
      const sure = await approve({ title: `Delete ${email} and everything in it?`, detail: 'Their conversations, projects, designs, settings, API keys and backups on this computer go for good. Nobody can bring them back.', yes: 'Delete the account' })
      return inTurn(async () => {
        if (admin(EVENTS['removed'][1]).id !== by.id) throw new AuthError('Someone else signed in, so nothing was deleted.')
        if (sure) {
          await registry.remove(id)
          log.add('removed', { account: id, by: by.id, detail: email })
        }
        return overview()
      })
    },
    allowAgain: (id) =>
      inTurn(async () => {
        const by = admin(EVENTS['unlocked'][1])
        const account = registry.get(id)
        const email = account && registry.emailOf(account)
        if (!account || !email) throw new AuthError('This account isn’t there any more.')
        await registry.setTries(counterOf('password', email), null)
        await registry.setTries(counterOf('code', email), null)
        log.add('unlocked', { account: id, by: by.id })
        return overview()
      }),
    setPolicy: ({ policy, password }) =>
      inTurn(async () => {
        const by = admin(EVENTS['policy'][1])
        await confirm(by, password)
        await registry.setPolicy(policy)
        log.add('policy', { by: by.id, account: by.id, detail: `New accounts ${policy.registration ? 'allowed' : 'not allowed'}, sign out after ${policy.idleMinutes} minutes` })
        return overview()
      }),
    see: async () => {
      admin('Read the alerts')
      await log.see()
      return overview()
    }
  }
}
