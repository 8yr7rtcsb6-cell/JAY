/** What JAY's server for online accounts answers, for the program and the web page alike. */

/** Its refusals, in words people can act on. */
const REASONS: Record<string, string> = {
  'sign-in': 'That email and password don’t match an account. Check both, or create an account.',
  email: 'That isn’t a full email address.',
  weak: 'That password is too short or too easy to guess. A few unrelated words work well.',
  exists: 'There is already an account with this email. Sign in instead.',
  session: 'Your sign-in ended. Sign in again.',
  password: 'That isn’t the password of your online account.',
  'no-password': 'This account has no password yet, because you came through Google or Apple. Use “Forgot password” to set one.',
  proof: 'That link was used already, is too old, or belongs to another device. Ask for a new one.',
  suspended: 'JAY’s administrator suspended this account, so nothing new goes to its cloud copy. You can still get, export and delete what is there.',
  'too-large': 'That is too much at once.',
  input: 'The server didn’t understand this. Update JAY, then try again.',
  unknown: 'The server doesn’t know this yet. Its version is older than yours.',
  server: 'Something went wrong on the server, and nothing was changed. Try again in a moment.',
  gone: 'This account isn’t there any more.',
  'not-allowed': 'Your online account isn’t an administrator of JAY.',
  code: 'That code isn’t right, was used already, or ran out.',
  unconfirmed: 'They have to confirm their email address first, or it could be someone else who typed it.',
  owner: 'Nobody can change or delete the owner here. A new code from the Supabase dashboard moves the ownership.',
  'owner-only': 'Only the owner can do this.',
  self: 'Another administrator has to do this for your account.',
  admin: 'Take away their administrator role first.',
  past: 'That day is already over.',
  'has-plan': 'You already pay for a plan. Choose “Manage or cancel” to change it.',
  'not-selling': 'Plans can’t be bought at the moment. Nothing was charged.',
  'no-buying': 'JAY’s administrator closed this for your account, so you can’t buy a plan. Nothing was charged.',
  'no-payments': 'There is no payment for this account to manage.',
  'in-team': 'You are in a team already. Leave it or end it first.',
  'no-team': 'You aren’t in this team any more.',
  'team-plan': 'Only someone with JAY Enterprise of their own can do this.',
  'team-name': 'Give the team a name.',
  'team-code': 'That code isn’t right, was used already, or ran out. Ask for a new one.',
  'team-full': 'The team is full. Remove someone or withdraw a code first.',
  'team-paused': 'The owner of this team has no Enterprise plan at the moment, so nobody can join.',
  'team-closed': 'JAY’s administrator closed this for your account, so you can’t join a team.',
  paying: 'They pay for a plan. End that in Stripe first, or they would go on paying.',
  seller: 'Stripe, which takes the payments, didn’t answer as expected. Nothing was changed here. Try again in a moment.',
  'no-seller': 'The server has no Stripe key yet. Save it in Supabase under Edge Functions, Secrets, as STRIPE_SECRET_KEY.',
  'seller-key': 'Stripe doesn’t accept the server’s key. Check STRIPE_SECRET_KEY in Supabase.',
  'seller-rights': 'The server’s Stripe key may not do all that JAY needs. The documentation lists the rights.',
  'seller-closed': 'Stripe doesn’t let your account take payments yet. Finish what its dashboard asks for, then try again.'
}
const waitText = (seconds: number): string => (seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${Math.ceil(seconds)} seconds`)

export const NO_ANSWER = 'Couldn’t reach JAY’s server. Check your internet connection. A free Supabase project also pauses after a week without use; its owner can wake it in the dashboard.'
export const ODD_ANSWER = 'The server answered with something JAY doesn’t understand.'

export function reasonFor(code: string, wait: unknown = null): string {
  if (code === 'wait') return `Too many tries. Wait ${waitText(typeof wait === 'number' ? wait : 60)}, then try again.`
  return Object.hasOwn(REASONS, code) ? (REASONS[code] ?? ODD_ANSWER) : 'The server refused this.'
}

/** Reads the envelope around every answer. */
export function readAnswer(answer: unknown): { ok: true; value: unknown } | { ok: false; code: string; message: string } {
  if (typeof answer === 'object' && answer !== null && 'ok' in answer) {
    if (answer.ok === true) return { ok: true, value: 'value' in answer ? answer.value : null }
    if ('error' in answer && typeof answer.error === 'string') return { ok: false, code: answer.error, message: reasonFor(answer.error, 'wait' in answer ? answer.wait : null) }
  }
  return { ok: false, code: 'odd', message: ODD_ANSWER }
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const words = (value: unknown): string => (typeof value === 'string' ? value : '')
const moment = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** One device where someone is signed in. */
export interface OnlineSession {
  id: string
  device: string
  createdAt: number
  seenAt: number
  until: number
  current: boolean
}
export const readSessions = (value: unknown): OnlineSession[] =>
  (Array.isArray(value) ? value : []).map(record).map((entry) => ({
    id: words(entry['id']), device: words(entry['device']), createdAt: moment(entry['createdAt']), seenAt: moment(entry['seenAt']), until: moment(entry['until']), current: entry['current'] === true
  }))

export const ONLINE_EVENTS: Record<string, string> = {
  registered: 'Account created',
  'signed-in': 'Signed in',
  'sign-in-failed': 'Wrong password',
  'signed-out': 'Signed out',
  'signed-out-all': 'Signed out everywhere',
  'session-ended': 'Another device signed out',
  'password-changed': 'Password changed',
  recovered: 'Password set anew',
  'recovery-failed': 'Wrong recovery code',
  'code-renewed': 'New recovery code made',
  confirmed: 'Email confirmed',
  'mail-asked': 'Link by email asked for',
  'mail-failed': 'The email couldn’t be sent',
  deleted: 'Account deleted',
  subscribed: 'Plan bought',
  'subscription-changed': 'Paid plan changed',
  'subscription-cancelled': 'Paid plan cancelled, runs until the end of its period',
  'payment-failed': 'Payment failed',
  'subscription-ended': 'Paid plan ended',
  'team-made': 'Team made',
  'team-invited': 'Code for the team made',
  'team-joined': 'Joined a team',
  'team-left': 'Left the team',
  'team-removed': 'Taken out of a team by its owner',
  'team-ended': 'Team ended'
}
/** Worth a second look. */
export const ONLINE_ALERTS = ['sign-in-failed', 'recovery-failed', 'recovered', 'mail-failed', 'payment-failed']

export interface OnlineEvent {
  id: number
  at: number
  type: string
  detail: string
  device: string
  /** The first half of the network address. */
  network: string
  /** Null when that account is gone, or when nobody has that email. Missing for one's own. */
  email: string | null
  hasAccount: boolean
}
export const readOnlineEvents = (value: unknown): OnlineEvent[] =>
  (Array.isArray(value) ? value : []).map(record).map((entry) => ({
    id: moment(entry['id']), at: moment(entry['at']), type: words(entry['type']), detail: words(entry['detail']), device: words(entry['device']), network: words(entry['network']),
    email: words(entry['email']) || null, hasAccount: entry['hasAccount'] === true
  }))

export interface ServerStatus {
  version: string
  postgres: string
  since: number
  databaseMs: number
  bytes: number
  items: number
  sessions: number
  signIns: number
  failures: number
  paused: number
  mailFailures: number
}
export function readStatus(value: unknown): ServerStatus {
  const entry = record(value)
  const count = (name: string): number => moment(entry[name])
  return {
    version: words(entry['version']), postgres: words(entry['postgres']), since: count('since'), databaseMs: count('databaseMs'), bytes: count('bytes'), items: count('items'),
    sessions: count('sessions'), signIns: count('signIns'), failures: count('failures'), paused: count('paused'), mailFailures: count('mailFailures')
  }
}
