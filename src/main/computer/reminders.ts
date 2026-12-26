import { randomUUID } from 'node:crypto'
import { REPEATS, type Reminder, type Repeat } from '@shared/computer'
import type { JsonFile } from '../services/jsonFile'
import { isRecord } from '../services/guards'
import { ComputerError } from './error'

const MOST = 500
const SNOOZE_MS = 10 * 60_000

function parse(value: unknown): Reminder | [] {
  if (!isRecord(value)) return []
  const { id, text, at, due } = value
  if (typeof id !== 'string' || typeof text !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return []
  return { id, text, at, repeat: REPEATS.find((entry) => entry === value['repeat']) ?? 'never', due: due === true }
}

/** The next time after `now`. Days are counted on the calendar, so 9:00 stays 9:00 when the clocks change. */
export function nextTime(at: number, repeat: Exclude<Repeat, 'never'>, now: number): number {
  const date = new Date(at)
  // Straight to today, so one that was missed for years doesn't take a thousand steps.
  const days = Math.max(0, Math.floor((now - at) / 86_400_000) - 1)
  date.setDate(date.getDate() + (repeat === 'weekly' ? Math.floor(days / 7) * 7 : days))
  do date.setDate(date.getDate() + (repeat === 'weekly' ? 7 : 1))
  while (date.getTime() <= now || (repeat === 'weekdays' && (date.getDay() === 0 || date.getDay() === 6)))
  return date.getTime()
}

export interface Reminders {
  list: () => Reminder[]
  add: (text: string, at: number, repeat: Repeat) => Promise<Reminder>
  remove: (id: string) => Promise<void>
  finish: (id: string) => Promise<void>
  snooze: (id: string) => Promise<void>
  /** Marks what is due and returns what became due just now. */
  check: () => Promise<Reminder[]>
}

export async function createReminders(file: JsonFile, now: () => number): Promise<Reminders> {
  const saved = await file.read()
  let reminders = (Array.isArray(saved) ? saved : []).flatMap(parse)
  const set = async (next: Reminder[]): Promise<void> => {
    reminders = next.toSorted((a, b) => a.at - b.at)
    await file.write(reminders)
  }
  const patch = (id: string, change: (reminder: Reminder) => Reminder | []): Promise<void> => set(reminders.flatMap((entry) => (entry.id === id ? change(entry) : entry)))
  return {
    list: () => reminders,
    async add(text, at, repeat) {
      if (reminders.length >= MOST) throw new ComputerError(`There are ${MOST} reminders already. Delete some under Computer first.`)
      const reminder: Reminder = { id: randomUUID(), text, at, repeat, due: false }
      await set([...reminders, reminder])
      return reminder
    },
    remove: (id) => patch(id, () => []),
    finish: (id) => patch(id, (entry) => (entry.repeat === 'never' ? [] : { ...entry, at: nextTime(entry.at, entry.repeat, now()), due: false })),
    async snooze(id) {
      const reminder = reminders.find((entry) => entry.id === id)
      if (!reminder) return
      // A repeating one keeps its own times, and the reminder in ten minutes stands alone.
      const again: Reminder = { id: randomUUID(), text: reminder.text, at: now() + SNOOZE_MS, repeat: 'never', due: false }
      const rest = reminders.flatMap((entry) => (entry.id !== id ? entry : entry.repeat === 'never' ? [] : { ...entry, at: nextTime(entry.at, entry.repeat, now()), due: false }))
      await set([...rest, again])
    },
    async check() {
      const fresh = reminders.filter(({ at, due }) => !due && at <= now())
      if (fresh.length > 0) await set(reminders.map((entry) => (fresh.includes(entry) ? { ...entry, due: true } : entry)))
      return fresh.map((entry) => ({ ...entry, due: true }))
    }
  }
}
