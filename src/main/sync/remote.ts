import { LOGIN_IDS, type LoginId } from '@shared/account'
import type { Credentials } from '@shared/cloudCopy'
import { LOCAL_ONLY } from '@shared/endpoint'
import { NO_ANSWER, ODD_ANSWER, readAnswer, readSessions, type OnlineSession } from '@shared/online'
import { readChoice, type Billing, type PlanChoice, type SoldPlan } from '@shared/plans'
import { readTeamState, type TeamAction, type TeamState } from '@shared/team'
import type { Vault } from '../cloud/vault'
import { isRecord } from '../services/guards'

const TIMEOUT_MS = 20_000
const SESSION = 'cloud-copy'

/** A reason the user should read. */
export class CloudCopyError extends Error {
  override readonly name = 'CloudCopyError'
  /** The server's own word for it, when it was the server that said no. */
  readonly code: string | null
  constructor(message: string, { code = null, ...options }: ErrorOptions & { code?: string | null } = {}) {
    super(message, options)
    this.code = code
  }
}

export interface RemoteItem {
  kind: string
  id: string
  revision: number
  folder: string | null
  /** Null when it was deleted. */
  data: unknown
}
export interface OutgoingItem {
  kind: string
  id: string
  /** The revision this computer saw last. 0 for none. */
  base: number
  folder: string | null
  data: unknown
}
export interface PushAnswer {
  kind: string
  id: string
  revision: number
  accepted: boolean
}

/** The plan someone picked, as their account remembers it. */
type Known = Pick<PlanChoice, 'plan' | 'billing' | 'at'>

/** What comes with a sign-in. */
export interface Arrival {
  known: Known | null
  /** Shown once and stored nowhere. Only for a new account, or after the old code was used. */
  recovery: string | null
}
export interface OnlineAccount {
  id: string
  email: string
  /** They showed that the address is theirs. */
  confirmed: boolean
  /** Whether it stays after JAY is closed. */
  remember: boolean
}

export interface Remote {
  account: () => Promise<OnlineAccount | null>
  signIn: (credentials: Credentials) => Promise<Arrival>
  /** Uses the recovery code up. `next` is the one that counts from now on. */
  recover: (input: { email: string; code: string; password: string; next: string; remember: boolean }) => Promise<Arrival>
  /** After Google, Apple or a link in an email. For someone who is signed in, it confirms their address. */
  exchange: (code: string, verifier: string, options: { forgot: boolean; remember: boolean }) => Promise<Arrival>
  /** Which services the project lets people sign in with. */
  logins: () => Promise<LoginId[]>
  loginAddress: (login: LoginId, back: string, challenge: string) => string
  saveChoice: (choice: Known) => Promise<void>
  /** The address of the page where they pay. */
  buy: (order: { plan: SoldPlan; billing: Billing }) => Promise<string>
  /** The address of the page where they change or cancel it. */
  manage: () => Promise<string>
  /** Makes the server ask whether the payment arrived. */
  hasPaid: () => Promise<boolean>
  /** Asks for the email with the link that signs in without the password. */
  sendLink: (email: string, back: string, challenge: string) => Promise<void>
  /** Without the old one only right after a link in an email. */
  setPassword: (change: { password: string; next: string }) => Promise<void>
  /** Looks at their team, or changes it. */
  team: (action: TeamAction) => Promise<TeamState>
  sessions: () => Promise<OnlineSession[]>
  endSession: (id: string) => Promise<void>
  /** Ends every sign-in of this account, also on other computers. */
  signOutEverywhere: () => Promise<void>
  /** Forgets the sign-in here, and on the server when it can be reached. */
  signOut: () => Promise<void>
  /** The sign-in itself, to carry it from the entrance into the account's own safe. */
  hand: () => Promise<string | null>
  take: (session: string) => Promise<void>
  /** What changed after this revision, oldest first. An empty list means that was all. */
  pull: (after: number) => Promise<RemoteItem[]>
  push: (items: OutgoingItem[]) => Promise<PushAnswer[]>
  erase: () => Promise<void>
  /** What the account may do, as the server says. */
  access: () => Promise<unknown>
  administer: (action: string, input: object) => Promise<unknown>
  claim: (code: string) => Promise<unknown>
  /** Enters the password once more. The server only lets administrators change something right after that. */
  prove: (password: string) => Promise<void>
}

interface Session extends OnlineAccount {
  /** Opens the account until the server ends it. The server keeps only its fingerprint. */
  token: string
}
const SYSTEMS: Record<string, string> = { win32: 'Windows', darwin: 'a Mac', linux: 'Linux' }

interface Options {
  /** `service` is where JAY's own server is. */
  project: { url: string; key: string; service: string }
  vault: Pick<Vault, 'get' | 'set' | 'remove'>
  mayConnect: () => boolean
}

/** For the entrance, where no account is open yet: it is gone with the program. */
export function createPocket(): Pick<Vault, 'get' | 'set' | 'remove'> {
  const kept = new Map<string, string>()
  return { get: async (id) => kept.get(id) ?? null, set: async (id, secret) => void kept.set(id, secret), remove: async (id) => void kept.delete(id) }
}

export function createRemote({ project, vault, mayConnect }: Options): Remote {
  const session = async (): Promise<Session | null> => {
    const saved = await vault.get(SESSION).catch(() => {
      throw new CloudCopyError('Your computer wouldn’t unlock the sign-in. Unlock your keychain, or sign in again.')
    })
    if (!saved) return null
    const read: unknown = JSON.parse(saved)
    // Before version 0.2 it was a pass of another kind, which opens nothing any more.
    return isRecord(read) && typeof read['token'] === 'string' ? { token: read['token'], id: String(read['id']), email: String(read['email']), confirmed: read['confirmed'] === true, remember: read['remember'] !== false } : null
  }

  const ask = async (address: string, options: RequestInit): Promise<Response> => {
    if (!mayConnect()) throw new CloudCopyError(LOCAL_ONLY)
    try {
      // A redirect could carry the sign-in to another server.
      return await fetch(address, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
    } catch (error) {
      throw new CloudCopyError(NO_ANSWER, { cause: error, code: 'away' })
    }
  }
  const call = async (route: string, input: object = {}, as: Session | null = null): Promise<unknown> => {
    const response = await ask(`${project.service}/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-jay-device': `JAY on ${SYSTEMS[process.platform] ?? 'a computer'}`, ...(as ? { Authorization: `Bearer ${as.token}` } : {}) },
      body: JSON.stringify(input)
    })
    const answer = readAnswer(await response.json().catch(() => null))
    if (answer.ok) return answer.value
    // Not JAY's server but something in front of it, usually while it restarts.
    if (answer.code === 'odd' && !response.ok) throw new CloudCopyError(`JAY’s server answered with HTTP ${response.status}. Try again in a moment.`, { code: 'away' })
    // Signing out and in again meanwhile leaves another one here, which still counts.
    if (answer.code === 'session' && as && (await session())?.token === as.token) await vault.remove(SESSION)
    throw new CloudCopyError(answer.message, { code: answer.code })
  }
  const own = async (route: string, input: object = {}): Promise<unknown> => {
    const saved = await session()
    if (!saved) throw new CloudCopyError('Sign in first.')
    return call(route, input, saved)
  }

  const enter = async (answer: unknown, remember: boolean): Promise<Arrival> => {
    const account = isRecord(answer) ? answer['account'] : null
    if (!isRecord(answer) || !isRecord(account) || typeof answer['token'] !== 'string' || typeof account['id'] !== 'string' || typeof account['email'] !== 'string') throw new CloudCopyError(ODD_ANSWER)
    await vault.set(SESSION, JSON.stringify({ token: answer['token'], id: account['id'], email: account['email'], confirmed: account['confirmed'] === true, remember } satisfies Session))
    // Users write this part of their account themselves, so it only ever holds wishes.
    return { known: readChoice(answer['choice']), recovery: typeof answer['recovery'] === 'string' ? answer['recovery'] : null }
  }
  const addressIn = (answer: unknown): string => {
    if (!isRecord(answer) || typeof answer['url'] !== 'string') throw new CloudCopyError(ODD_ANSWER)
    return answer['url']
  }
  const listOf = (answer: unknown): Record<string, unknown>[] => {
    if (!Array.isArray(answer) || !answer.every(isRecord)) throw new CloudCopyError(ODD_ANSWER)
    return answer
  }

  return {
    account: async () => {
      const saved = await session()
      return saved && { id: saved.id, email: saved.email, confirmed: saved.confirmed, remember: saved.remember }
    },

    signIn: async ({ email, password, create, remember = true, recovery }) =>
      enter(await call(create ? 'register' : 'sign-in', { email, password, remember, ...(recovery ? { recovery } : {}) }), remember),
    recover: async (input) => enter(await call('recover', input), input.remember),
    async exchange(code, verifier, { forgot, remember }) {
      const saved = await session()
      const answer = await call('email/finish', { code, verifier, forgot, remember }, saved)
      if (!isRecord(answer) || answer['confirmed'] !== true) return enter(answer, remember)
      if (saved) await vault.set(SESSION, JSON.stringify({ ...saved, confirmed: true }))
      return { known: null, recovery: null }
    },

    async logins() {
      const response = await ask(`${project.url}/auth/v1/settings`, { headers: { apikey: project.key } })
      const answer: unknown = await response.json().catch(() => null)
      const on = isRecord(answer) && isRecord(answer['external']) ? answer['external'] : {}
      return LOGIN_IDS.filter((id) => on[id] === true)
    },
    loginAddress: (login, back, challenge) =>
      `${project.url}/auth/v1/authorize?${new URLSearchParams({ provider: login, redirect_to: back, code_challenge: challenge, code_challenge_method: 's256' })}`,

    buy: async (order) => addressIn(await own('buy', order)),
    manage: async () => addressIn(await own('manage')),
    async hasPaid() {
      const answer = await own('buy/check')
      return isRecord(answer) && answer['paying'] === true
    },
    saveChoice: async (choice) => void (await own('choice', choice)),
    sendLink: async (email, back, challenge) => void (await call('email/start', { email, back, challenge })),
    setPassword: async (change) => void (await own('password', change)),
    team: async (action) => readTeamState(await own('team', action)),
    sessions: async () => readSessions(await own('sessions')),
    endSession: async (id) => void (await own('session/end', { id })),

    async signOutEverywhere() {
      await own('sign-out-all')
      await vault.remove(SESSION)
    },
    async signOut() {
      const saved = await session().catch(() => null)
      await vault.remove(SESSION)
      if (saved && mayConnect()) await call('sign-out', {}, saved).catch(() => undefined)
    },
    hand: () => vault.get(SESSION),
    take: (saved) => vault.set(SESSION, saved),

    async pull(after) {
      return listOf(await own('copy/pull', { after })).map((row) => ({
        kind: String(row['kind']),
        id: String(row['id']),
        revision: Number(row['revision']),
        folder: typeof row['folder'] === 'string' ? row['folder'] : null,
        data: row['data'] ?? null
      }))
    },
    push: async (items) =>
      listOf(await own('copy/push', { items })).map((row) => ({ kind: String(row['kind']), id: String(row['id']), revision: Number(row['revision']), accepted: row['accepted'] === true })),
    erase: async () => void (await own('copy/erase')),

    async access() {
      const answer = await own('me')
      const saved = await session()
      const account = isRecord(answer) && isRecord(answer['account']) ? answer['account'] : {}
      // Confirmed on another device, perhaps.
      if (saved && saved.id === account['id'] && saved.confirmed !== (account['confirmed'] === true)) await vault.set(SESSION, JSON.stringify({ ...saved, confirmed: account['confirmed'] === true }))
      return isRecord(answer) ? answer['standing'] : null
    },
    administer: (action, input) => own('admin', { action, input }),
    claim: (code) => own('claim', { code }),
    prove: async (password) => void (await own('prove', { password }))
  }
}
