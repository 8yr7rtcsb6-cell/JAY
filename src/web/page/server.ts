import type { AdminApi } from '@/lib/adminApi'
import { readAdminLog, readOverview, readStanding, readUsers, type AdminAction, type AdminOverview, type Standing } from '@shared/admin'
import { LOGIN_IDS, type LoginId } from '@shared/account'
import type { WorkReply } from '@shared/engineering'
import { readChoice, type Billing, type PlanId, type SoldPlan } from '@shared/plans'
import { readTeamState, type TeamAction } from '@shared/team'
import { NO_ANSWER, ODD_ANSWER, readAnswer, readOnlineEvents, readSessions, readStatus, type OnlineEvent, type OnlineSession } from '@shared/online'

/** Whoever is signed in here. The browser keeps the sign-in in a cookie this page can't read. */
export interface Me {
  email: string
  confirmed: boolean
  hasPassword: boolean
  stayDays: number
  /** The plan they picked in JAY, while that costs nothing. */
  picked: PlanId | null
  standing: Standing | null
}
export interface Arrival {
  me: Me
  recovery: string | null
  /** They came through the link for a forgotten password. */
  mustSetPassword: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
let onEnd = (): void => undefined
/** Runs when the server says that nobody is signed in any more. */
export const whenEnded = (listener: () => void): void => void (onEnd = listener)

async function ask<T>(route: string, input: object, read: (value: unknown) => T): Promise<WorkReply<T>> {
  let reply: unknown
  try {
    const response = await fetch(`/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jay-page': '1' }, body: JSON.stringify(input) })
    reply = await response.json()
  } catch {
    return { ok: false, message: NO_ANSWER }
  }
  const answer = readAnswer(reply)
  if (answer.ok) return { ok: true, value: read(answer.value) }
  if (answer.code === 'session' && route !== 'me') onEnd()
  return { ok: false, message: answer.message }
}

const meOf = (value: unknown): Me | null => {
  if (!isRecord(value) || !isRecord(value['account'])) return null
  const { email, confirmed } = value['account']
  return {
    email: String(email), confirmed: confirmed === true, hasPassword: value['hasPassword'] !== false, stayDays: typeof value['stayDays'] === 'number' ? value['stayDays'] : 30, picked: readChoice(value['choice'])?.plan ?? null,
    standing: readStanding(value['standing'], Date.now())
  }
}
const arrive = async (route: string, input: object): Promise<WorkReply<Arrival>> => {
  const reply = await ask(route, input, (value) => {
    const me = meOf(value)
    return me && isRecord(value) ? { me, recovery: typeof value['recovery'] === 'string' ? value['recovery'] : null, mustSetPassword: value['forgot'] === true } : null
  })
  return !reply.ok ? reply : reply.value ? { ok: true, value: reply.value } : { ok: false, message: ODD_ANSWER }
}
const nothing = (): null => null
const payPage = (value: unknown): string => (isRecord(value) ? String(value['url']) : '')

export const server = {
  /** Null for nobody. */
  me: () => ask('me', {}, meOf),
  signIn: (input: { email: string; password: string; remember: boolean }) => arrive('sign-in', input),
  register: (input: { email: string; password: string; remember: boolean }) => arrive('register', input),
  recover: (input: { email: string; code: string; password: string; remember: boolean }) => arrive('recover', input),
  sendLink: (input: { email: string; forgot: boolean; remember: boolean }) => ask('email/start', input, nothing),
  /** `confirmed` when they were signed in already and only showed that the address is theirs. */
  finish: async (code: string): Promise<WorkReply<Arrival | 'confirmed'>> => {
    const reply = await ask('email/finish', { code }, (value) => {
      if (isRecord(value) && value['confirmed'] === true) return 'confirmed' as const
      const me = meOf(value)
      return me && isRecord(value) ? { me, recovery: null, mustSetPassword: value['forgot'] === true } : null
    })
    return !reply.ok ? reply : reply.value ? { ok: true, value: reply.value } : { ok: false, message: ODD_ANSWER }
  },
  logins: () => ask('logins', {}, (value): LoginId[] => LOGIN_IDS.filter((id) => Array.isArray(value) && value.includes(id))),
  addressFor: (login: LoginId, remember: boolean) => ask('with', { login, remember }, String),
  signOut: () => ask('sign-out', {}, nothing),
  signOutAll: () => ask('sign-out-all', {}, nothing),
  sessions: () => ask('sessions', {}, readSessions),
  endSession: async (id: string): Promise<WorkReply<OnlineSession[]>> => {
    const reply = await ask('session/end', { id }, nothing)
    return reply.ok ? ask('sessions', {}, readSessions) : reply
  },
  activity: (): Promise<WorkReply<OnlineEvent[]>> => ask('activity', {}, readOnlineEvents),
  setPassword: (input: { password: string; next: string }) => ask('password', input, nothing),
  newCode: (password: string) => ask('recovery-code', { password }, (value) => (isRecord(value) ? String(value['recovery']) : '')),
  /** Both give the address of Stripe's page. */
  buy: (order: { plan: SoldPlan; billing: Billing }) => ask('buy', order, payPage),
  manage: () => ask('manage', {}, payPage),
  team: (action: TeamAction) => ask('team', action, readTeamState),
  stay: (stayDays: number) => ask('settings', { stayDays }, nothing),
  delete: (password: string) => ask('delete', { password }, nothing)
}

const admin = <T,>(action: string, input: object, read: (value: unknown) => T): Promise<WorkReply<T>> => ask('admin', { action, input }, read)
const overview = async (): Promise<WorkReply<AdminOverview>> => {
  const reply = await admin('overview', {}, readOverview)
  return !reply.ok ? reply : reply.value ? { ok: true, value: reply.value } : { ok: false, message: ODD_ANSWER }
}
/** The same pages as in JAY, answered by the server itself. */
export const webAdmin: AdminApi = {
  async claim({ code, password }) {
    const proof = await ask('prove', { password }, nothing)
    if (!proof.ok) return proof
    const reply = await ask('claim', { code }, nothing)
    return reply.ok ? ask('me', {}, (value) => meOf(value)?.standing ?? null) : reply
  },
  overview,
  users: (question) => admin('users', question, readUsers),
  log: (before) => admin('log', before === null ? {} : { before }, readAdminLog),
  security: (before) => admin('security', before === null ? {} : { before }, readOnlineEvents),
  status: () => admin('status', {}, readStatus),
  async act({ action, password }: { action: AdminAction; password: string }) {
    const proof = await ask('prove', { password }, nothing)
    if (!proof.ok) return proof
    const { type, ...input } = action
    const reply = await admin(type, 'settings' in input ? input.settings : input, nothing)
    return reply.ok ? overview() : reply
  }
}
