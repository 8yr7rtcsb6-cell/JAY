import type { Machine, MachineStatus } from '@shared/forge'
import type { Http, HttpAnswer } from '../http'
import { ForgeError } from '../gcode'

export type Report = Omit<MachineStatus, 'id' | 'simulation'>

/** A file that a person has approved, byte for byte. */
export interface Approved {
  /** Made by JAY from letters and digits only. */
  name: string
  file: Uint8Array
}

/**
 * How JAY talks to one kind of machine. This is all it can do. There is no way to send a command of
 * one’s own, and nothing here may ever clear a fault, release a stop or switch a machine on.
 */
export interface Link {
  status: () => Promise<Report>
  /** Hands over the file and starts it. Called only by `forge.ts`, after a person approved it. */
  start: (approved: Approved) => Promise<void>
  pause: () => Promise<void>
  resume: () => Promise<void>
  stop: () => Promise<void>
  /** Where the machine says its camera is. It still has to be allowed by the user. */
  camera: () => Promise<string | null>
  /** Fetches a picture from the machine itself, when that needs the same sign-in as everything else. */
  picture?: (address: URL) => Promise<HttpAnswer>
}

export interface LinkTools {
  machine: Machine
  http: Http
  /** The key or password, or null when there is none. */
  secret: () => Promise<string | null>
}

export const report = (state: Report['state'], message = '', rest: Partial<Report> = {}): Report => ({ state, message, work: null, temperatures: [], ...rest })

export function jsonOf({ body }: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'))
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Not what this kind of machine would answer.
  }
  throw new ForgeError('Something else is answering at this address.')
}

type Loose = Record<string, unknown>
export const inner = (value: unknown, ...path: string[]): Loose => {
  let here: unknown = value
  for (const name of path) here = typeof here === 'object' && here !== null ? (here as Loose)[name] : undefined
  return typeof here === 'object' && here !== null && !Array.isArray(here) ? (here as Loose) : {}
}
export const numberOr = <T>(value: unknown, otherwise: T): number | T => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise)
/** Text from a machine: one short line. */
export const lineOf = (value: unknown): string => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 160) : '')

export const temperature = (name: string, now: unknown, target: unknown): Report['temperatures'] =>
  typeof now === 'number' ? [{ name, now, target: numberOr(target, 0) }] : []

/** A camera at "localhost" is on the machine’s own computer, not on this one. */
export function seenFromHere(address: string, base: string, machine: string): string {
  const url = new URL(address, base)
  if (/^(?:localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(url.hostname)) url.hostname = new URL(machine).hostname
  return url.href
}

export function expectOk({ status }: HttpAnswer, conflict = 'The machine isn’t ready for this. Look at it, then try again.'): void {
  if (status >= 200 && status < 300) return
  if (status === 401 || status === 403) throw new ForgeError('The machine refused the key or password. Connect it again.')
  if (status === 409) throw new ForgeError(conflict)
  if (status >= 300 && status < 400) throw new ForgeError('The machine sends JAY to another address. Enter that one instead.')
  throw new ForgeError(`The machine refused with code ${status}.`)
}
