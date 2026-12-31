import { isRecord } from './fields'
import { isBilling, isSold, PLAN_IDS, PREMIUM_IDS, type PlanId, type PremiumId, type Subscription } from './plans'
import { CLOUD_PROVIDERS, type CloudProviderId } from './providers'

/**
 * JAY's own administration, for the online accounts. The administrator of one computer is something else,
 * see `security.ts`. The database decides everything here (`supabase/migrations`), and JAY shows it.
 */
export type AdminRole = 'owner' | 'admin'
export const ADMIN_ROLES: Record<AdminRole, string> = { owner: 'Owner', admin: 'Administrator' }

export const INTEGRATIONS = {
  'cloud-copy': { name: 'Cloud copy', about: 'Syncing the library through Supabase.' },
  machines: { name: 'Real machines', about: 'Connecting and starting them. Watching, pausing and stopping always work.' },
  packages: { name: 'npm packages', about: 'Getting new ones for skills. Installed skills keep theirs.' }
} as const
export type IntegrationId = keyof typeof INTEGRATIONS
export const INTEGRATION_IDS = Object.keys(INTEGRATIONS) as IntegrationId[]

/** What holds for everyone with an online account. */
export interface AppSettings {
  /** While nobody is charged, anyone may pick Maker or Professional. */
  openProfessional: boolean
  /** Professional features that Community has too. */
  community: PremiumId[]
  blockedProviders: CloudProviderId[]
  blockedIntegrations: IntegrationId[]
  /** Shown to everyone. Empty for none. */
  notice: string
}
export const NOTICE_MAX = 300
export const NOTE_MAX = 200
export const DEFAULT_APP: AppSettings = { openProfessional: false, community: [], blockedProviders: [], blockedIntegrations: [], notice: '' }

/** What the server last said about whoever is signed in. */
export interface Standing {
  role: AdminRole | null
  access: 'granted' | 'revoked' | null
  /** The plan they were given. */
  given: PlanId | null
  /** When a grant ends. Null for never. */
  until: number | null
  suspended: boolean
  settings: AppSettings
  /** The team they are in, or made. */
  team: { name: string; owner: string; isOwner: boolean; isOpen: boolean } | null
  /** A paid period the server vouches for. */
  subscription: Subscription | null
  /** Whether plans cost money, for this person. */
  selling: 'test' | 'live' | null
  /** When it said so. */
  at: number
}

const PROVIDER_IDS = CLOUD_PROVIDERS.map(({ id }) => id)
/** A newer JAY may know more names, so unknown ones are left out. */
const pick = <T extends string>(known: readonly T[], value: unknown): T[] => (Array.isArray(value) ? known.filter((id) => value.includes(id)) : [])
export function readAppSettings(value: unknown): AppSettings {
  if (!isRecord(value)) return DEFAULT_APP
  const { openProfessional, community, blockedProviders, blockedIntegrations, notice } = value
  return {
    openProfessional: openProfessional === true,
    community: pick(PREMIUM_IDS, community),
    blockedProviders: pick(PROVIDER_IDS, blockedProviders),
    blockedIntegrations: pick(INTEGRATION_IDS, blockedIntegrations),
    notice: typeof notice === 'string' ? notice.slice(0, NOTICE_MAX) : ''
  }
}
const numberOr = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const roleOf = (value: unknown): AdminRole | null => (value === 'owner' || value === 'admin' ? value : null)
const accessOf = (value: unknown): Standing['access'] => (value === 'granted' || value === 'revoked' ? value : null)
const subscriptionOf = (value: unknown): Subscription | null => {
  if (!isRecord(value)) return null
  const { plan, billing, startedAt, paidUntil, state } = value
  return isSold(plan) && isBilling(billing) && typeof startedAt === 'number' && typeof paidUntil === 'number'
    ? { plan, billing, startedAt, paidUntil, state: state === 'ending' || state === 'unpaid' ? state : 'active' }
    : null
}
const planOf = (value: unknown): PlanId | null => PLAN_IDS.find((id) => id === value) ?? null
/** A server from before there were four plans only says that something was given. */
const givenOf = ({ given, access }: Record<string, unknown>): PlanId | null => planOf(given) ?? (access === 'granted' ? 'professional' : null)
const sellingOf = (value: unknown): Standing['selling'] => (value === 'test' || value === 'live' ? value : null)
const teamOf = (value: unknown): Standing['team'] => (isRecord(value) ? { name: textOf(value['name']), owner: textOf(value['owner']), isOwner: value['isOwner'] === true, isOpen: value['isOpen'] === true } : null)
/** Since there are teams, `gift` is what the administrator gave. The older words also stand for a place in a team. */
const giftOf = (value: Record<string, unknown>): Pick<Standing, 'access' | 'given' | 'until'> => {
  if (!('gift' in value)) return { access: givenOf(value) ? 'granted' : accessOf(value['access']), given: givenOf(value), until: numberOr(value['until']) }
  const gift = isRecord(value['gift']) ? value['gift'] : null
  const given = planOf(gift?.['plan'])
  return { access: given ? 'granted' : value['access'] === 'revoked' ? 'revoked' : null, given, until: numberOr(gift?.['until']) }
}
export const readStanding = (value: unknown, at: number): Standing | null =>
  isRecord(value) ? { role: roleOf(value['role']), ...giftOf(value), team: teamOf(value['team']), suspended: value['suspended'] === true, settings: readAppSettings(value['settings']), subscription: subscriptionOf(value['pays'] ?? value['paid']), selling: sellingOf(value['selling']), at } : null

export interface AdminOverview {
  role: AdminRole
  setupAt: number | null
  settings: AppSettings
  users: number
  /** Signed in with a password, Google or Apple in the last seven days. */
  activeWeek: number
  newWeek: number
  granted: number
  revoked: number
  suspended: number
  paying: number
  /** Whether JAY takes money, and with what kind of key the server could. */
  selling: 'test' | 'live' | null
  sellerKey: 'test' | 'live' | null
}
export const readOverview = (value: unknown): AdminOverview | null => {
  const role = isRecord(value) ? roleOf(value['role']) : null
  if (!isRecord(value) || !role) return null
  const count = (name: string): number => numberOr(value[name]) ?? 0
  return { role, setupAt: numberOr(value['setupAt']), settings: readAppSettings(value['settings']), users: count('users'), activeWeek: count('activeWeek'), newWeek: count('newWeek'), granted: count('granted'), revoked: count('revoked'), suspended: count('suspended'), paying: count('paying'), selling: sellingOf(value['selling']), sellerKey: sellingOf(value['sellerKey']) }
}

export interface AdminUser {
  id: string
  /** Empty when Apple hides it. */
  email: string
  createdAt: number
  lastSignIn: number | null
  confirmed: boolean
  /** What they picked themselves. A wish, never a payment. */
  picked: PlanId | null
  role: AdminRole | null
  access: Standing['access']
  given: PlanId | null
  /** The team they are in, or made. */
  team: { name: string; isOwner: boolean } | null
  /** What they pay for. */
  paid: Subscription | null
  until: number | null
  note: string
  suspended: boolean
  /** What the server makes of all that. */
  plan: PlanId
  /** On how many devices they are signed in. */
  sessions: number
}
export const USER_FILTERS = { all: 'Everyone', granted: 'Given a plan', paying: 'Paying', revoked: 'Set to Community', suspended: 'Suspended', admins: 'Administrators' } as const
export type UserFilter = keyof typeof USER_FILTERS
export const USERS_PAGE = 50
export interface UserPage {
  total: number
  users: AdminUser[]
}
export function readUsers(value: unknown): UserPage {
  const users = isRecord(value) && Array.isArray(value['users']) ? value['users'].filter(isRecord) : []
  return {
    total: isRecord(value) ? (numberOr(value['total']) ?? 0) : 0,
    users: users.map((user) => ({
      id: textOf(user['id']), email: textOf(user['email']), createdAt: numberOr(user['createdAt']) ?? 0, lastSignIn: numberOr(user['lastSignIn']), confirmed: user['confirmed'] === true,
      picked: planOf(user['wish'] ?? user['picked']), given: givenOf(user), paid: subscriptionOf(user['paid']),
      team: isRecord(user['team']) ? { name: textOf(user['team']['name']), isOwner: user['team']['owner'] === true } : null,
      role: roleOf(user['role']), access: givenOf(user) ? 'granted' : accessOf(user['access']), until: numberOr(user['until']), note: textOf(user['note']), suspended: user['suspended'] === true,
      plan: planOf(user['level']) ?? (user['plan'] === 'PROFESSIONAL' ? 'professional' : 'community'), sessions: numberOr(user['sessions']) ?? 0
    }))
  }
}

export const ADMIN_EVENTS: Record<string, string> = {
  'code-made': 'Owner code made in the Supabase dashboard',
  'owner-set-up': 'Owner set up',
  'owner-recovered': 'Ownership moved with a new code',
  'claim-refused': 'Wrong owner code',
  refused: 'Administrator’s action refused',
  granted: 'Plan given',
  revoked: 'Set to Community',
  reset: 'Plan back to the usual rules',
  suspended: 'Account suspended',
  restored: 'Account no longer suspended',
  'made-admin': 'Made an administrator',
  'made-user': 'No longer an administrator',
  'signed-out': 'Signed out on all devices',
  deleted: 'Account deleted',
  settings: 'JAY’s settings changed',
  'selling-started': 'Payments started',
  'selling-stopped': 'Payments stopped'
}
/** Worth a second look. */
export const ADMIN_ALERTS = ['selling-started', 'selling-stopped', 'owner-recovered', 'claim-refused', 'refused']
export interface AdminEvent {
  id: number
  at: number
  action: string
  detail: string
  /** Null when that account is gone, or when it happened in the dashboard. */
  actor: string | null
  byDashboard: boolean
  subject: string | null
  hasSubject: boolean
}
export const LOG_PAGE = 100
export const readAdminLog = (value: unknown): AdminEvent[] =>
  (Array.isArray(value) ? value.filter(isRecord) : []).map((event) => ({
    id: numberOr(event['id']) ?? 0, at: numberOr(event['at']) ?? 0, action: textOf(event['action']), detail: textOf(event['detail']),
    actor: textOf(event['actor']) || null, byDashboard: event['byDashboard'] === true, subject: textOf(event['subject']) || null, hasSubject: event['hasSubject'] === true
  }))

/** Everything an administrator can change. The password goes along each time. */
export type AdminAction =
  | { type: 'grant'; id: string; plan: Exclude<PlanId, 'community'>; until: number | null; note: string }
  | { type: 'revoke'; id: string; note: string }
  | { type: 'reset' | 'restore' | 'suspend' | 'sign-out' | 'delete'; id: string }
  | { type: 'role'; id: string; role: 'admin' | 'user' }
  | { type: 'settings'; settings: AppSettings }
  /** Starts or stops taking money for the plans. Only the owner may. */
  | { type: 'sell'; on: boolean }

/** For the owner, in the SQL editor of the Supabase dashboard. */
export const OWNER_CODE_SQL = 'select * from private.new_owner_code();'
