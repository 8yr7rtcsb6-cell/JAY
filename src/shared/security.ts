/** Accounts on this computer. The account at Supabase is something else, see `account.ts`. */

export type Role = 'admin' | 'user'
export const ROLE_NAMES: Record<Role, string> = { admin: 'Administrator', user: 'User' }

export const PASSWORD = { min: 12, max: 128 }
export const EMAIL_MAX = 254

export interface Me {
  id: string
  email: string
  role: Role
  /** The email belongs to them for sure, because they signed in online with it. */
  confirmed: boolean
  /** The computer's own key was lost, so an administrator shows the recovery code once. */
  mustProve: boolean
}

export interface AuthState {
  me: Me | null
  /** Nobody has an account yet. Whoever makes the first one is the administrator. */
  first: boolean
  /** There is work from before accounts, and it goes to the first one. */
  hasOldWork: boolean
  mayRegister: boolean
}

export interface Policy {
  /** Whether anyone at this computer may make an account. */
  registration: boolean
  /** JAY signs out after this long without anyone at the computer. */
  idleMinutes: number
}
export const IDLE_CHOICES = [5, 15, 30, 60, 240] as const
/** Nobody stays signed in for longer than this. */
export const SESSION_HOURS = 24

/** What the log can hold, how serious it is, and how it reads. Never a password, a key or a code. */
export const EVENTS = {
  created: ['info', 'Account created'],
  'signed-in': ['info', 'Signed in'],
  'sign-in-failed': ['warn', 'Wrong password'],
  'sign-in-unknown': ['warn', 'Sign-in with an email that has no account'],
  'locked-out': ['alert', 'Sign-in paused after too many wrong passwords'],
  'signed-in-after-failures': ['alert', 'Signed in after several wrong passwords'],
  'signed-out': ['info', 'Signed out'],
  expired: ['info', 'Signed out automatically'],
  'password-changed': ['info', 'Password changed'],
  recovered: ['alert', 'Account recovered with the recovery code'],
  'recovery-failed': ['warn', 'Wrong recovery code'],
  'code-renewed': ['info', 'New recovery code made'],
  confirmed: ['info', 'Email confirmed'],
  'confirmation-failed': ['warn', 'Wrong password when asked to confirm'],
  'role-changed': ['warn', 'Role changed'],
  removed: ['warn', 'Account deleted'],
  unlocked: ['info', 'Sign-in allowed again'],
  policy: ['warn', 'Security settings changed'],
  'admin-proved': ['warn', 'Administrator confirmed with the recovery code'],
  altered: ['alert', 'Account files were changed outside JAY'],
  'key-lost': ['alert', 'This computer’s own key was lost, and a new one was made'],
  'log-lost': ['alert', 'The security log was missing or damaged, and starts anew'],
  damaged: ['alert', 'A stored file was changed outside JAY or damaged'],
  'not-allowed': ['alert', 'An administrator’s action was refused'],
  'blocked-call': ['alert', 'A request from outside JAY’s own window was refused'],
  'blocked-page': ['alert', 'JAY’s window tried to open another page, and was stopped'],
  'work-moved': ['info', 'Earlier work encrypted and moved into the account'],
  'key-saved': ['info', 'API key saved'],
  'key-removed': ['info', 'API key removed'],
  'skill-installed': ['info', 'Skill installed or updated'],
  'skill-removed': ['info', 'Skill removed'],
  'repair-tested': ['info', 'Test of a repair of JAY approved'],
  'repair-installed': ['warn', 'JAY’s own code was repaired'],
  'repair-undone': ['warn', 'A repair of JAY was undone'],
  'version-restored': ['warn', 'JAY went back to an earlier version'],
  'online-in': ['info', 'Signed in to the online account'],
  'online-out': ['info', 'Signed out of the online account'],
  'backup-saved': ['info', 'Full backup saved to a file'],
  exported: ['info', 'Data exported to a readable file'],
  'data-deleted': ['warn', 'Stored data deleted']
} as const satisfies Record<string, readonly ['info' | 'warn' | 'alert', string]>
export type EventType = keyof typeof EVENTS
export const isEventType = (value: unknown): value is EventType => typeof value === 'string' && Object.hasOwn(EVENTS, value)

export interface SecurityEvent {
  at: number
  type: EventType
  /** Whom it is about. Null when that isn't known. */
  account: string | null
  /** Who did it, when it was somebody else. */
  by: string | null
  /** A few plain words, such as the name of a service. */
  detail: string
}
/** With the names an administrator may see. */
export type NamedEvent = SecurityEvent & { email: string | null; byEmail: string | null }

export interface AccountInfo {
  id: string
  email: string
  role: Role
  createdAt: number
  lastSignIn: number | null
  confirmed: boolean
  /** Until when sign-ins are paused, or null. */
  pausedUntil: number | null
  /** The file says something an administrator never set. */
  altered: boolean
}

export interface Check {
  id: string
  label: string
  ok: boolean
  detail: string
}

export interface SecurityOverview {
  accounts: AccountInfo[]
  session: { email: string; since: number; until: number; idleMinutes: number }
  events: NamedEvent[]
  /** Alerts up to this moment were looked at. */
  seenUntil: number
  checks: Check[]
  policy: Policy
}

const COMMON = ['password', 'passwort', 'qwerty', 'azerty', 'qwertz', 'letmein', 'welcome', 'iloveyou', 'administrator', 'trustno1', 'football', 'baseball', 'dragon', 'monkey', 'sunshine', 'princess', 'superman', 'changeme', 'jayjayjay']
const RUNS = ['01234567890123456789', '98765432109876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '1q2w3e4r5t6y7u8i9o0p']

/** Why this password isn't good enough, or null. Length counts, not strange characters. */
export function passwordProblem(password: string, email = ''): string | null {
  const length = [...password].length
  if (length < PASSWORD.min) return `Use at least ${PASSWORD.min} characters. A few unrelated words work well.`
  if (length > PASSWORD.max) return `Use at most ${PASSWORD.max} characters.`
  const plain = password.toLowerCase()
  if (new Set(plain).size < 5) return 'This repeats the same few characters. Use something less regular.'
  const name = email.toLowerCase().split('@')[0] ?? ''
  if (name.length >= 4 && plain.includes(name)) return 'Don’t use your email address in it.'
  // What is left once the guessable part is gone has to stand on its own.
  const rest = [...COMMON, ...RUNS.flatMap((run) => [run.slice(0, 10), run.slice(0, 8), run.slice(0, 6), run.slice(1, 9)])].reduce((text, part) => text.replaceAll(part, ''), plain)
  return rest.length < 8 ? 'This is one of the first passwords people try. Use something else.' : null
}

export const cleanEmail = (email: string): string => email.normalize('NFKC').trim().toLowerCase()
export const isEmail = (email: string): boolean => email.length <= EMAIL_MAX && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)
