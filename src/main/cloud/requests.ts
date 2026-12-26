import type { RequestCaps } from '@shared/types'
import { createJsonFile } from '../services/jsonFile'

const MINUTE_MS = 60_000

/** Counts requests to paid services, so a mistake or a loop can't send them without end. */
export interface RequestLog {
  today: () => number
  /** Which cap leaves no room for another request. */
  full: (caps: RequestCaps) => keyof RequestCaps | null
  /** Call this right before sending. It counts straight away. */
  add: () => void
}

export async function createRequestLog(path: string, now: () => Date): Promise<RequestLog> {
  const file = createJsonFile(path)
  const saved = await file.read()
  /** Send times of today's requests. */
  let times = Array.isArray(saved) ? saved.filter((time): time is number => Number.isFinite(time)) : []

  const current = (): number[] => {
    const midnight = new Date(now()).setHours(0, 0, 0, 0)
    times = times.filter((time) => time >= midnight)
    return times
  }

  return {
    today: () => current().length,
    full: ({ perDay, perMinute }) => {
      const sent = current()
      if (perDay !== null && sent.length >= perDay) return 'perDay'
      const since = now().getTime() - MINUTE_MS
      const recent = sent.filter((time) => time > since).length
      return perMinute !== null && recent >= perMinute ? 'perMinute' : null
    },
    add: () => {
      times = [...current(), now().getTime()]
      // The count in memory still holds, so a full disk doesn't cost the user their reply.
      file.write(times).catch(() => console.warn('[jay] could not save the request count'))
    }
  }
}
