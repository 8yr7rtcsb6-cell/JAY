import { listOf, number, oneOf, readShape, Refusal, shape, text, type Field, type ReadShape } from '@shared/fields'
import { parseMachine, parseRecipe, START_CHECK_IDS, type MachineDraft } from '@shared/forge'
import { isRecord } from '../services/guards'
import type { PrepareInput, StartInput } from './forge'
import { MOST_BYTES } from './gcode'

/** Three million triangles, which is more than the generators take. */
const MOST_MODEL = 84 + 50 * 3_000_000

export function parseId(value: unknown): string {
  if (typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)) return value
  throw new Refusal('This isn’t a valid id')
}
const id: Field<string> = { schema: { type: 'string' }, read: parseId }

const read = <S extends Parameters<typeof readShape>[0]>(form: S, value: unknown): ReadShape<S> => {
  if (!isRecord(value)) throw new Refusal('This has to be an object')
  return readShape(form, value) as ReadShape<S>
}
function bytes(value: unknown, most: number): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Refusal('This isn’t a file')
  if (value.byteLength > most) throw new Refusal('This file is too large for JAY')
  return value
}

export const parsePresetName = (value: unknown): string => text(200).read(value, 'printer')

export function parseMachineChange(value: unknown): { id: string; machine: MachineDraft } {
  if (!isRecord(value)) throw new Refusal('A change has to be an object')
  return { id: parseId(value['id']), machine: parseMachine(value['machine']) }
}

export function parsePrepare(value: unknown): PrepareInput {
  if (!isRecord(value)) throw new Refusal('A request has to be an object')
  return {
    machine: parseId(value['machine']),
    name: text(200).read(value['name'], 'name'),
    recipe: parseRecipe(value['recipe']),
    stl: bytes(value['stl'], MOST_MODEL)
  }
}

export function parseOpen(value: unknown): { machine: string; name: string; file: Uint8Array } {
  if (!isRecord(value)) throw new Refusal('A request has to be an object')
  return { machine: parseId(value['machine']), name: text(300).read(value['name'], 'name'), file: bytes(value['file'], MOST_BYTES) }
}

const START = shape({ machine: id, checks: listOf(oneOf(START_CHECK_IDS), START_CHECK_IDS.length) }, { job: id, program: text(120) })
/** A simulated machine needs no confirmed points, and `forge.ts` insists on all of them for a real one. */
export function parseStart(value: unknown): StartInput {
  if (isRecord(value) && Array.isArray(value['checks']) && value['checks'].length === 0) {
    const { checks: _, ...rest } = value
    return { ...read(shape({ machine: id }, { job: id, program: text(120) }), rest), checks: [] }
  }
  return read(START, value)
}

const ACT = shape({ id, action: oneOf(['pause', 'resume', 'stop', 'press', 'release']) }, {})
export const parseAct = (value: unknown): ReadShape<typeof ACT> => read(ACT, value)

const PACE = shape({ id, pace: number(1, 600) }, {})
export const parsePace = (value: unknown): ReadShape<typeof PACE> => read(PACE, value)

export function parseCamera(value: unknown): { id: string; address: string } {
  if (!isRecord(value) || typeof value['address'] !== 'string' || value['address'].length > 500) throw new Refusal('This isn’t an address')
  return { id: parseId(value['id']), address: value['address'].trim() }
}
