import type { CadPart, Cut, Shifts, Target } from '@shared/cad'
import { clashes, draw, measure } from './answers'
import { packBody, unpackBody } from './bodyFile'
import { createBuilder, cutOpen, shownOf, type Bodies, type Shown } from './design'
import { drawing } from './drawing'
import { bodyKey } from './keep'
import { Refused, type Solid } from './solid'
import { readStep } from './stepRead'
import { writeStep } from './stepWrite'

/** Everything JAY's CAD engine can be asked for. */
export type CadTask =
  | { do: 'build'; parts: CadPart[]; cut: Cut | null }
  | { do: 'measure'; parts: CadPart[]; cut: Cut | null; targets: [Target, Target] }
  | { do: 'clashes'; parts: CadPart[] }
  | { do: 'drawing'; parts: CadPart[]; cut: Cut | null; shifts: Shifts }
  | { do: 'step'; parts: CadPart[] }
  | { do: 'read'; bytes: Uint8Array }

export interface CadAnswer {
  result: Record<string, unknown>
  files: Uint8Array<ArrayBuffer>[]
}
export type CadReply = ({ ok: true } & CadAnswer) | { ok: false; code: string; part?: string; step?: number; detail?: string }

/** Bodies of STEP files come packed, under the key the recipe finds them with. */
export type PackedBodies = readonly { key: string; bytes: Uint8Array }[]

export interface Engine {
  run: (task: CadTask, bodies: PackedBodies, pause: () => void) => CadReply
}

/** Remembers finished steps and bodies from one task to the next. */
export function createEngine(): Engine {
  const packed = new Map<string, Uint8Array>()
  const opened = new Map<string, Solid>()
  const builder = createBuilder()

  const bodies: Bodies = (feature) => {
    const key = bodyKey(feature)
    return {
      key,
      solid: () => {
        const known = opened.get(key)
        if (known) return known
        const bytes = packed.get(key)
        if (!bytes) throw new Refused('damaged')
        const solid = unpackBody(bytes)
        opened.set(key, solid)
        packed.delete(key)
        return solid
      }
    }
  }

  function answer(task: CadTask, pause: () => void): CadAnswer {
    if (task.do === 'read') {
      const { parts, bodies: found, skipped } = readStep(Buffer.from(task.bytes).toString('latin1'), pause)
      return { result: { parts, skipped }, files: found.map(packBody) }
    }
    const whole = shownOf(task.parts, builder(task.parts, bodies, pause), task.do === 'drawing' ? task.shifts : {})
    const open = (cut: Cut | null): Shown[] => (cut ? cutOpen(whole, cut) : whole)
    switch (task.do) {
      case 'build': {
        const { parts, lengths, bytes } = draw(open(task.cut), task.cut)
        return { result: { parts, lengths }, files: [bytes] }
      }
      case 'measure':
        return { result: { ...measure(open(task.cut), task.targets) }, files: [] }
      case 'clashes':
        return { result: { clashes: clashes(whole, pause) }, files: [] }
      case 'drawing':
        return { result: { views: drawing(whole, ['front', 'top', 'right', 'iso'], task.cut, pause) }, files: [] }
      case 'step':
        return { result: {}, files: [Buffer.from(writeStep(whole, new Date()), 'latin1')] }
    }
  }

  return {
    run(task, more, pause) {
      for (const { key, bytes } of more) packed.set(key, bytes)
      try {
        return { ok: true, ...answer(task, pause) }
      } catch (error) {
        if (error instanceof Refused) return { ok: false, code: error.code, ...error.where }
        // Never expected. The code alone tells the user that this step didn't work.
        return { ok: false, code: 'unexpected', detail: error instanceof Error ? `${error.message} ${error.stack?.split('\n')[1]?.trim() ?? ''}` : 'unknown' }
      }
    }
  }
}
