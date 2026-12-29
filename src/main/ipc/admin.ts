import type { BrowserWindow } from 'electron'
import { NOTE_MAX, NOTICE_MAX, readAppSettings, USER_FILTERS, type AdminAction, type AppSettings, type UserFilter } from '@shared/admin'
import { PLAN_IDS } from '@shared/plans'
import { IPC } from '@shared/ipc'
import { PASSWORD } from '@shared/security'
import type { Admin } from '../account/admin'
import { isRecord } from '../services/guards'
import { reply } from './cloudCopy'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** The messages never repeat what was sent, because it may be a password. */
function text(value: unknown, most: number): string {
  if (typeof value !== 'string' || value.length > most) throw new TypeError('Not a text of the right length')
  return value
}
const whole = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new TypeError('Not a number')
  return value
}
function parseSettings(value: unknown): AppSettings {
  const read = readAppSettings(value)
  // Reading leaves out what it doesn't know. Here that would quietly save something else than was asked for.
  const same = isRecord(value) && value['openProfessional'] === read.openProfessional && value['notice'] === read.notice && (['community', 'blockedProviders', 'blockedIntegrations'] as const).every((name) => {
    const list = value[name]
    return Array.isArray(list) && list.length === read[name].length
  })
  if (!same || read.notice.length > NOTICE_MAX) throw new TypeError('Unknown settings')
  return read
}
export function parseAdminAction(value: unknown): { action: AdminAction; password: string } {
  if (!isRecord(value) || !isRecord(value['action'])) throw new TypeError('Not an action')
  const password = text(value['password'], PASSWORD.max * 4)
  const { type, id, note, until, role, settings, plan, on } = value['action']
  if (type === 'settings') return { action: { type, settings: parseSettings(settings) }, password }
  if (type === 'sell') {
    if (typeof on !== 'boolean') throw new TypeError('Neither on nor off')
    return { action: { type, on }, password }
  }
  if (typeof id !== 'string' || !ID.test(id)) throw new TypeError('Not an account')
  switch (type) {
    case 'grant': {
      const given = PLAN_IDS.find((name) => name === plan)
      if (!given || given === 'community') throw new TypeError('Unknown plan')
      return { action: { type, id, plan: given, until: until === null ? null : whole(until), note: text(note, NOTE_MAX) }, password }
    }
    case 'revoke':
      return { action: { type, id, note: text(note, NOTE_MAX) }, password }
    case 'reset':
    case 'suspend':
    case 'restore':
    case 'sign-out':
    case 'delete':
      return { action: { type, id }, password }
    case 'role':
      if (role !== 'admin' && role !== 'user') throw new TypeError('Unknown role')
      return { action: { type, id, role }, password }
    default:
      throw new TypeError('Unknown action')
  }
}
export function parseUserQuestion(value: unknown): { search: string; filter: UserFilter; offset: number } {
  if (!isRecord(value)) throw new TypeError('Not a question')
  const filter = (Object.keys(USER_FILTERS) as UserFilter[]).find((name) => name === value['filter'])
  if (!filter) throw new TypeError('Unknown filter')
  return { search: text(value['search'], 254).trim(), filter, offset: whole(value['offset']) }
}
export function parseClaim(value: unknown): { code: string; password: string } {
  if (!isRecord(value)) throw new TypeError('Not a claim')
  return { code: text(value['code'], 100), password: text(value['password'], PASSWORD.max * 4) }
}

/** Anyone may call these. The server refuses whoever isn't an administrator, whatever this program says. */
export function registerAdmin(handle: Handle, admin: Admin): void {
  handle(IPC.adminStanding, () => admin.standing())
  handle(IPC.adminRefresh, () => reply(async () => {
    await admin.refresh()
    return admin.standing()
  }))
  handle(IPC.adminClaim, (_, input) => reply(async () => {
    const { code, password } = parseClaim(input)
    return admin.claim(code, password)
  }))
  handle(IPC.adminOverview, () => reply(admin.overview))
  handle(IPC.adminUsers, (_, input) => reply(async () => admin.users(parseUserQuestion(input))))
  handle(IPC.adminLog, (_, input) => reply(async () => admin.log(input === null ? null : whole(input))))
  handle(IPC.adminSecurity, (_, input) => reply(async () => admin.security(input === null ? null : whole(input))))
  handle(IPC.adminStatus, () => reply(admin.status))
  handle(IPC.adminAct, (_, input) => reply(async () => {
    const { action, password } = parseAdminAction(input)
    return admin.act(action, password)
  }))
}
