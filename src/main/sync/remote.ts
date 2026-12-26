import { LOGIN_IDS, type LoginId } from '@shared/account'
import { LOCAL_ONLY } from '@shared/endpoint'
import type { Credentials } from '@shared/cloudCopy'
import { readChoice, type PlanChoice } from '@shared/plans'
import type { Vault } from '../cloud/vault'
import { isRecord } from '../services/guards'

const TIMEOUT_MS = 20_000
/** A new pass is fetched this long before the old one runs out. */
const EARLY_MS = 60_000
const PAGE = 200
const SESSION = 'cloud-copy'

/** A reason the user should read. */
export class CloudCopyError extends Error {
  override readonly name = 'CloudCopyError'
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

export interface Remote {
  account: () => Promise<{ id: string; email: string } | null>
  /** Both answer with the plan the account remembers, or null. */
  signIn: (credentials: Credentials) => Promise<Known | null>
  exchange: (code: string, verifier: string) => Promise<Known | null>
  /** Which services the project lets people sign in with. */
  logins: () => Promise<LoginId[]>
  loginAddress: (login: LoginId, back: string, challenge: string) => string
  saveChoice: (choice: Known) => Promise<void>
  /** Asks Supabase for the email with the link that signs in without the password. */
  sendReset: (email: string, back: string, challenge: string) => Promise<void>
  setPassword: (password: string) => Promise<void>
  /** Ends every sign-in of this account, also on other computers. */
  signOutEverywhere: () => Promise<void>
  /** Forgets the sign-in here, and at Supabase when it can be reached. */
  signOut: () => Promise<void>
  /** What changed after this revision, oldest first. An empty list means that was all. */
  pull: (after: number) => Promise<RemoteItem[]>
  push: (items: OutgoingItem[]) => Promise<PushAnswer[]>
  erase: () => Promise<void>
  /** What the account may do, as the database says. */
  access: () => Promise<unknown>
  administer: (action: string, input: object) => Promise<unknown>
  claim: (code: string) => Promise<unknown>
  /** Enters the password once more. The database only lets administrators change something right after that. */
  prove: (password: string) => Promise<void>
}

interface Session {
  id: string
  email: string
  refresh: string
}

/** Supabase's own codes, in words people can act on. */
const REASONS: Record<string, string> = {
  JY001: 'JAY’s administrator suspended this account, so nothing new goes to its cloud copy. You can still get, export and delete what is there.',
  invalid_credentials: 'That email and password don’t match an account. Check both, or create an account.',
  email_not_confirmed: 'This account isn’t confirmed yet. Click the link in the email from Supabase, then sign in.',
  user_already_exists: 'There is already an account with this email. Sign in instead.',
  email_exists: 'There is already an account with this email. Sign in instead.',
  weak_password: 'That password is too easy to guess. Use a longer one.',
  same_password: 'That is the password you have now.',
  reauthentication_needed: 'Supabase wants a fresh sign-in for this. Sign out, sign in, then try again.',
  signup_disabled: 'This Supabase project doesn’t take new accounts.',
  email_address_invalid: 'Supabase doesn’t accept this email address.',
  email_address_not_authorized: 'Supabase only sends mail to members of the project’s team until you set up your own mail server there.',
  over_email_send_rate_limit: 'Supabase sent too many emails in a short time. Try again in an hour.',
  over_request_rate_limit: 'Too many tries in a short time. Wait a few minutes.'
}

interface Options {
  project: { url: string; key: string }
  vault: Vault
  mayConnect: () => boolean
  now?: () => number
}

export function createRemote({ project, vault, mayConnect, now = Date.now }: Options): Remote {
  let pass: { token: string; until: number } | null = null

  const call = async (path: string, { method = 'POST', body, token }: { method?: string; body?: unknown; token?: string } = {}): Promise<unknown> => {
    if (!mayConnect()) throw new CloudCopyError(LOCAL_ONLY)
    let response: Response
    try {
      response = await fetch(`${project.url}${path}`, {
        method,
        headers: { apikey: project.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        // A redirect could carry the sign-in to another server.
        redirect: 'error'
      })
    } catch (error) {
      throw new CloudCopyError('Couldn’t reach Supabase. Check your internet connection. A free project also pauses after a week without use; you can wake it in the Supabase dashboard.', { cause: error })
    }
    const text = await response.text()
    let answer: unknown = null
    try {
      answer = text ? JSON.parse(text) : null
    } catch {
      // Not JSON, usually a proxy's error page. The status says enough.
    }
    if (response.ok) return answer
    const code = isRecord(answer) ? String(answer['error_code'] ?? answer['code'] ?? '') : ''
    if (REASONS[code]) throw new CloudCopyError(REASONS[code])
    if (path.startsWith('/auth/v1/token?grant_type=refresh_token') && response.status < 500) {
      pass = null
      await vault.remove(SESSION)
      throw new CloudCopyError('Your sign-in ended. Sign in again.')
    }
    // 42P01 and PGRST2xx: the table or the function isn't there.
    if (/^(42P01|PGRST2)/.test(code)) throw new CloudCopyError('The database in this Supabase project isn’t set up for JAY.')
    throw new CloudCopyError(`Supabase answered with HTTP ${response.status}. Try again in a moment.`)
  }

  const session = async (): Promise<Session | null> => {
    const saved = await vault.get(SESSION).catch(() => {
      throw new CloudCopyError('Your computer wouldn’t unlock the sign-in. Unlock your keychain, or sign in again.')
    })
    return saved ? (JSON.parse(saved) as Session) : null
  }

  /** Users can write this part of their account themselves, so it may only ever hold wishes. */
  const known = (answer: unknown): Known | null => {
    const user = isRecord(answer) ? answer['user'] : null
    const own = isRecord(user) ? user['user_metadata'] : null
    return isRecord(own) ? readChoice(own['jay_plan']) : null
  }
  const enter = async (answer: unknown): Promise<Known | null> => {
    await keep(answer)
    return known(answer)
  }

  /** Every use of a refresh token replaces it, so the new one is stored before anything else. */
  const keep = async (answer: unknown): Promise<string> => {
    const user = isRecord(answer) && isRecord(answer['user']) ? answer['user'] : null
    if (!isRecord(answer) || !user || typeof answer['access_token'] !== 'string' || typeof answer['refresh_token'] !== 'string' || typeof user['id'] !== 'string') {
      throw new CloudCopyError('Supabase answered with something JAY doesn’t understand.')
    }
    await vault.set(SESSION, JSON.stringify({ id: user['id'], email: String(user['email'] ?? ''), refresh: answer['refresh_token'] } satisfies Session))
    pass = { token: answer['access_token'], until: now() + Number(answer['expires_in'] ?? 3600) * 1000 }
    return pass.token
  }

  /** One change of the sign-in at a time, or an old one could take the place of a new one. */
  let turn: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = turn.then(run)
    turn = next.catch(() => undefined)
    return next
  }
  const token = (): Promise<string> => inTurn(freshPass)
  const freshPass = async (): Promise<string> => {
    if (pass && pass.until - EARLY_MS > now()) return pass.token
    const saved = await session()
    if (!saved) throw new CloudCopyError('Sign in first.')
    return keep(await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: saved.refresh } }))
  }

  const listOf = (answer: unknown): Record<string, unknown>[] => {
    if (!Array.isArray(answer) || !answer.every(isRecord)) throw new CloudCopyError('Supabase answered with something JAY doesn’t understand.')
    return answer
  }

  return {
    account: async () => {
      const saved = await session()
      return saved && { id: saved.id, email: saved.email }
    },

    async signIn({ email, password, create }) {
      if (!create) return enter(await call('/auth/v1/token?grant_type=password', { body: { email, password } }))
      const answer = await call('/auth/v1/signup', { body: { email, password } })
      if (isRecord(answer) && 'access_token' in answer) return enter(answer)
      // Supabase doesn't say outright that an account exists, but such an answer has no identities.
      if (isRecord(answer) && Array.isArray(answer['identities']) && answer['identities'].length === 0) throw new CloudCopyError(REASONS['user_already_exists'])
      throw new CloudCopyError('Your account is made. Supabase sent you an email: click the link in it, then sign in here. The page it opens may stay empty, and that’s fine.')
    },

    exchange: async (code, verifier) => enter(await call('/auth/v1/token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } })),

    async logins() {
      const answer = await call('/auth/v1/settings', { method: 'GET' })
      const on = isRecord(answer) && isRecord(answer['external']) ? answer['external'] : {}
      return LOGIN_IDS.filter((id) => on[id] === true)
    },

    loginAddress: (login, back, challenge) =>
      `${project.url}/auth/v1/authorize?${new URLSearchParams({ provider: login, redirect_to: back, code_challenge: challenge, code_challenge_method: 's256' })}`,

    saveChoice: async (choice) => void (await call('/auth/v1/user', { method: 'PUT', body: { data: { jay_plan: choice } }, token: await token() })),

    sendReset: async (email, back, challenge) =>
      void (await call(`/auth/v1/recover?${new URLSearchParams({ redirect_to: back })}`, { body: { email, code_challenge: challenge, code_challenge_method: 's256' } })),

    setPassword: async (password) => void (await call('/auth/v1/user', { method: 'PUT', body: { password }, token: await token() })),

    async signOutEverywhere() {
      await call('/auth/v1/logout?scope=global', { token: await token() })
      pass = null
      await vault.remove(SESSION)
    },

    async signOut() {
      const held = pass
      pass = null
      await vault.remove(SESSION)
      if (held && mayConnect()) await call('/auth/v1/logout?scope=local', { token: held.token }).catch(() => undefined)
    },

    async pull(after) {
      const rows = listOf(await call(`/rest/v1/library_items?select=kind,id,revision,folder,data&revision=gt.${after}&order=revision&limit=${PAGE}`, { method: 'GET', token: await token() }))
      return rows.map((row) => ({
        kind: String(row['kind']),
        id: String(row['id']),
        revision: Number(row['revision']),
        folder: typeof row['folder'] === 'string' ? row['folder'] : null,
        data: row['data'] ?? null
      }))
    },

    async push(items) {
      const rows = listOf(await call('/rest/v1/rpc/push_library_items', { body: { items }, token: await token() }))
      return rows.map((row) => ({ kind: String(row['kind']), id: String(row['id']), revision: Number(row['revision']), accepted: row['accepted'] === true }))
    },

    erase: async () => void (await call('/rest/v1/library_items?revision=gt.0', { method: 'DELETE', token: await token() })),

    access: async () => call('/rest/v1/rpc/jay_access', { body: {}, token: await token() }),
    administer: async (action, input) => call('/rest/v1/rpc/jay_admin', { body: { action, input }, token: await token() }),
    claim: async (code) => call('/rest/v1/rpc/jay_claim', { body: { code }, token: await token() }),
    prove: (password) =>
      inTurn(async () => {
        const saved = await session()
        if (!saved) throw new CloudCopyError('Sign in first.')
        const before = pass
        const answer = await call('/auth/v1/token?grant_type=password', { body: { email: saved.email, password } }).catch((error: unknown) => {
          throw error instanceof CloudCopyError && error.message === REASONS['invalid_credentials'] ? new CloudCopyError('That isn’t the password of your online account.') : error
        })
        if ((await session())?.id !== saved.id) throw new CloudCopyError('You signed out in the meantime, so nothing was changed.')
        await keep(answer)
        // The sign-in before this one isn't needed any more.
        if (before) await call('/auth/v1/logout?scope=local', { token: before.token }).catch(() => undefined)
      })
  }
}
