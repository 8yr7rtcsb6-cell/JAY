import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanEmail, IDLE_CHOICES, type Policy, type Role } from '@shared/security'
import { isRecord } from '../services/guards'
import { createJsonFile } from '../services/jsonFile'
import type { Device } from './device'
import type { Locks } from './keys'
import { SealError } from './seal'

/** Everything here may be read by a thief: the password is an Argon2id hash, and the key is locked. */
export interface Account {
  id: string
  /** For finding the account by email, without the email being readable. */
  salt: string
  tag: string
  /** Sealed with the computer's key. */
  email: string
  role: Role
  createdAt: number
  lastSignIn: number | null
  confirmedAt: number | null
  hash: string
  locks: Locks
  /** Made with the computer's key, over everything that decides who gets in as what. Without it a role counts for nothing. */
  stamp: string
}

interface Tries {
  count: number
  /** No try before this. */
  until: number
  at: number
  /** Counts for an account that exists. Made-up emails can't push these out. */
  known: boolean
}

export interface Registry {
  all: () => Account[]
  get: (id: string) => Account | null
  find: (email: string) => Account | null
  /** Null when the computer's key was lost and they haven't signed in since. */
  emailOf: (account: Account) => string | null
  /** What they may do. An altered file gives nothing. */
  roleOf: (account: Account) => Role
  isAltered: (account: Account) => boolean
  add: (email: string, role: Role, secrets: Pick<Account, 'hash' | 'locks'>, id: string, at: number) => Promise<Account>
  change: (id: string, change: Partial<Pick<Account, 'role' | 'lastSignIn' | 'confirmedAt' | 'hash' | 'locks'>> & { email?: string }) => Promise<Account>
  remove: (id: string) => Promise<void>
  homeOf: (id: string) => string
  policy: () => Policy
  setPolicy: (policy: Policy) => Promise<void>
  tries: (what: string) => Tries
  setTries: (what: string, tries: Tries | null) => Promise<void>
}

const ID = /^[0-9a-f-]{36}$/
const MOST_TRIES = 200
const DEFAULTS: Policy = { registration: true, idleMinutes: 30 }
/** When the settings were lost or altered. */
const STRICT: Policy = { registration: false, idleMinutes: 15 }

const isText = (value: unknown): value is string => typeof value === 'string'
function parseAccount(value: unknown, id: string): Account | null {
  if (!isRecord(value) || value['id'] !== id) return null
  const { salt, tag, email, role, createdAt, lastSignIn, confirmedAt, hash, locks, stamp } = value
  if (![salt, tag, email, hash, stamp].every(isText) || typeof createdAt !== 'number' || !isRecord(locks)) return null
  const { password, recovery } = locks
  if (!isRecord(password) || !isRecord(recovery) || ![password['salt'], password['key'], recovery['salt'], recovery['key']].every(isText)) return null
  if (typeof password['memory'] !== 'number' || typeof password['rounds'] !== 'number') return null
  return {
    id, salt, tag, email, hash, stamp, createdAt, locks,
    role: role === 'admin' ? 'admin' : 'user',
    lastSignIn: typeof lastSignIn === 'number' ? lastSignIn : null,
    confirmedAt: typeof confirmedAt === 'number' ? confirmedAt : null
  } as unknown as Account
}

/**
 * `accounts/<id>/account.json` has the account, and `security/accounts` a second copy, because
 * without it nobody could open that account's work. `accounts/<id>/home` has the work itself.
 */
export async function createRegistry(root: string, device: Device): Promise<Registry> {
  const folder = join(root, 'accounts')
  const copies = join(root, 'security', 'accounts')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await mkdir(copies, { recursive: true, mode: 0o700 })
  const filesOf = (id: string) => [createJsonFile(join(folder, id, 'account.json')), createJsonFile(join(copies, `${id}.json`))]
  const files = new Map<string, ReturnType<typeof filesOf>>()

  const stampOf = ({ id, role, tag, confirmedAt, hash, locks: { password, recovery } }: Account): string =>
    device.seal.print(['account2', id, role, tag, confirmedAt ?? '', hash, password.memory, password.rounds, password.salt, password.key, recovery.salt, recovery.key].join('|'))
  /** The first version left the password out. */
  const oldStampOf = ({ id, role, tag, confirmedAt }: Account): string => device.seal.print(['account', id, role, tag, confirmedAt ?? ''].join('|'))
  const tagOf = (email: string, salt: string): string => createHash('sha256').update(`${salt}|${cleanEmail(email)}`).digest('hex')
  const equal = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const isAltered = (account: Account): boolean => !equal(account.stamp, stampOf(account))
  const store = async (account: Account): Promise<void> => {
    const own = files.get(account.id) ?? filesOf(account.id)
    files.set(account.id, own)
    for (const file of own) await file.write(account)
  }

  const stateFile = createJsonFile(join(root, 'security', 'state.json'))
  const saved = await stateFile.read()
  const state = isRecord(saved) ? saved : {}
  const policyStamp = ({ registration, idleMinutes }: Policy, version = 'policy2'): string => device.seal.print(`${version}|${registration}|${idleMinutes}`)
  const readPolicy = (): { policy: Policy; isOld: boolean } | null => {
    const { registration, idleMinutes, stamp } = isRecord(state['policy']) ? state['policy'] : {}
    const known = IDLE_CHOICES.find((minutes) => minutes === idleMinutes)
    if (typeof registration !== 'boolean' || !known || !isText(stamp)) return null
    const read = { registration, idleMinutes: known }
    const isOld = equal(stamp, policyStamp(read, 'policy'))
    return isOld || equal(stamp, policyStamp(read)) ? { policy: read, isOld } : null
  }
  const known = readPolicy()
  /** Old stamps count once, until this file has a new one. */
  const upgrade = (account: Account | null): Account | null =>
    account && known?.isOld && isAltered(account) && equal(account.stamp, oldStampOf(account)) ? { ...account, stamp: stampOf(account) } : account

  const accounts = new Map<string, Account>()
  const names = new Set([...(await readdir(folder)), ...(await readdir(copies)).map((name) => name.replace(/\.json$/, ''))].filter((name) => ID.test(name)))
  for (const id of names) {
    const own = filesOf(id)
    files.set(id, own)
    const [first, second] = await Promise.all(own.map(async (file) => upgrade(parseAccount(await file.read(), id))))
    const account = [first, second].find((entry) => entry && !isAltered(entry)) ?? first ?? second
    if (!account) continue
    accounts.set(id, account)
    if (!first || !second || known?.isOld) await store(account)
  }

  let policy = known?.policy ?? (accounts.size === 0 && !isRecord(state['policy']) ? DEFAULTS : STRICT)
  const tries = new Map<string, Tries>()
  for (const [what, value] of Object.entries(isRecord(state['tries']) ? state['tries'] : {})) {
    if (isRecord(value) && typeof value['count'] === 'number' && typeof value['until'] === 'number' && typeof value['at'] === 'number') tries.set(what, { count: value['count'], until: value['until'], at: value['at'], known: value['known'] === true })
  }
  const saveState = (): Promise<void> => stateFile.write({ policy: { ...policy, stamp: policyStamp(policy) }, tries: Object.fromEntries(tries) })
  if (!saved || known?.isOld) await saveState()

  const get = (id: string): Account | null => accounts.get(id) ?? null
  const place = (id: string): string => `email/${id}`
  return {
    all: () => [...accounts.values()].toSorted((a, b) => a.createdAt - b.createdAt),
    get,
    find: (email) => [...accounts.values()].find(({ salt, tag }) => equal(tagOf(email, salt), tag)) ?? null,
    emailOf: ({ id, email }) => {
      try {
        return device.seal.openText(email, place(id))
      } catch (error) {
        if (error instanceof SealError) return null
        throw error
      }
    },
    roleOf: (account) => (isAltered(account) ? 'user' : account.role),
    isAltered,
    async add(email, role, secrets, id, at) {
      const salt = randomBytes(16).toString('base64')
      const account = { id, salt, tag: tagOf(email, salt), email: device.seal.closeText(cleanEmail(email), place(id)), role, createdAt: at, lastSignIn: null, confirmedAt: null, ...secrets, stamp: '' }
      account.stamp = stampOf(account)
      await store(account)
      accounts.set(id, account)
      return account
    },
    async change(id, { email, ...change }) {
      const before = get(id)
      if (!before) throw new Error('There is no such account')
      const next = { ...before, ...change, ...(email === undefined ? {} : { email: device.seal.closeText(cleanEmail(email), place(id)) }) }
      // An altered file isn't made good in passing.
      if (change.role !== undefined || !isAltered(before)) next.stamp = stampOf(next)
      await store(next)
      accounts.set(id, next)
      return next
    },
    async remove(id) {
      if (!accounts.delete(id)) return
      files.delete(id)
      await rm(join(copies, `${id}.json`), { force: true })
      await rm(join(folder, id), { recursive: true, force: true })
    },
    homeOf: (id) => join(folder, id, 'home'),
    policy: () => policy,
    setPolicy: (next) => {
      policy = next
      return saveState()
    },
    tries: (what) => tries.get(what) ?? { count: 0, until: 0, at: 0, known: false },
    setTries: (what, next) => {
      tries.delete(what)
      if (next) tries.set(what, next)
      // Those who tried longest ago go first.
      const strangers = [...tries].filter(([, { known: isKnown }]) => !isKnown)
      for (const [old] of strangers.slice(0, Math.max(0, strangers.length - MOST_TRIES))) tries.delete(old)
      return saveState()
    }
  }
}

export const newAccountId = (): string => randomUUID()

/** Whether anyone ever had an account here, asked before anything else is opened. */
export async function hasAccounts(root: string): Promise<boolean> {
  const found = await Promise.all([join(root, 'accounts'), join(root, 'security', 'accounts')].map((folder) => readdir(folder).catch((): string[] => [])))
  return found.flat().some((name) => ID.test(name.replace(/\.json$/, '')))
}
