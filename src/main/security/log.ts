import { EVENTS, isEventType, type EventType, type SecurityEvent } from '@shared/security'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'

const MOST = 2000
/** The same thing over and over counts once in this time, so nobody can flush the log by repeating it. */
const AGAIN_MS = 10_000
/** Each of these counts, and the waits between tries keep them few. */
const EACH: EventType[] = ['sign-in-failed', 'recovery-failed', 'confirmation-failed']

export interface SecurityLog {
  add: (type: EventType, about?: { account?: string | null; by?: string | null; detail?: string }) => void
  all: () => SecurityEvent[]
  seenUntil: () => number
  see: () => Promise<void>
  /** Resolves once everything is on the disk. */
  settled: () => Promise<void>
}

const parse = (value: unknown): SecurityEvent | null => {
  if (!isRecord(value) || typeof value['at'] !== 'number' || !isEventType(value['type'])) return null
  const text = (name: string): string | null => (typeof value[name] === 'string' ? (value[name] as string) : null)
  return { at: value['at'], type: value['type'], account: text('account'), by: text('by'), detail: text('detail') ?? '' }
}

export async function createSecurityLog(file: JsonFile, now: () => number, isNew: boolean): Promise<SecurityLog> {
  const saved = await file.read()
  const root = isRecord(saved) ? saved : null
  let events = Array.isArray(root?.['events']) ? root['events'].flatMap((entry) => parse(entry) ?? []) : []
  let seenUntil = typeof root?.['seenUntil'] === 'number' ? root['seenUntil'] : 0
  let writing: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => (writing = file.write({ events, seenUntil }).catch((error: unknown) => console.error('[jay] The security log couldn’t be saved', error)))

  const add: SecurityLog['add'] = (type, { account = null, by = null, detail = '' } = {}) => {
    const [last] = events
    const same = last && last.type === type && last.account === account && last.by === by && last.detail === detail
    if (same && now() - last.at < AGAIN_MS && EVENTS[type][0] !== 'info' && (account === null || !EACH.includes(type))) return
    events = [{ at: now(), type, account, by, detail: detail.slice(0, 200) }, ...events]
    // Alerts stay longer than everything else.
    if (events.length > MOST) {
      const oldest = events.findLastIndex((event) => EVENTS[event.type][0] !== 'alert')
      events = events.toSpliced(oldest === -1 ? events.length - 1 : oldest, 1)
    }
    void save()
  }
  if (!root && !isNew) add('log-lost')

  return {
    add,
    all: () => events,
    seenUntil: () => seenUntil,
    see: () => {
      seenUntil = now()
      return save()
    },
    settled: () => writing
  }
}
