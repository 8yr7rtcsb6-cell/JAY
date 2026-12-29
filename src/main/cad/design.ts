import { createHash } from 'node:crypto'
import type { CadPart, Cut, Feature, Shifts } from '@shared/cad'
import { combine } from './boolean'
import { volumeOf } from './facts'
import { between, follow, placeOf } from './features'
import { block } from './shapes'
import { boxOf, moved, Refused, type Solid } from './solid'
import { add, type Box, size, sub, vec } from './vec'

export interface Shown {
  part: CadPart
  solid: Solid
}
/** Bodies of imported parts, by their key. */
export type Bodies = (feature: Feature & { do: 'body' }) => { key: string; solid: () => Solid }

const MOST_KEPT = 300
const MOST_POINTS = 3_000_000

/**
 * Follows recipes and remembers every step, so a change to the last feature doesn't build the ones before it again.
 * A step is known by everything that went into it.
 */
export function createBuilder(): (parts: readonly CadPart[], bodies: Bodies, pause: () => void) => (part: CadPart) => Solid | null {
  const kept = new Map<string, Solid>()
  let points = 0
  const keep = (key: string, solid: Solid): void => {
    kept.set(key, solid)
    points += solid.points.length
    for (const [old, { points: some }] of kept) {
      if ((kept.size <= MOST_KEPT && points <= MOST_POINTS) || old === key) break
      kept.delete(old)
      points -= some.length
    }
  }

  return (parts, bodies, pause) => {
    const done = new Map<string, { key: string; solid: Solid | null }>()
    const running = new Set<string>()
    const byId = new Map(parts.map((part) => [part.id, part]))

    const build = (part: CadPart): { key: string; solid: Solid | null } => {
      const before = done.get(part.id)
      if (before) return before
      if (running.has(part.id)) throw new Refused('circle')
      running.add(part.id)
      let key = ''
      let solid: Solid | null = null
      part.features.forEach((feature, step) => {
        try {
          pause()
          const { id: _, ...numbers } = feature
          let inputs = JSON.stringify(numbers)
          let other: Solid | null = null
          if (feature.do === 'combine') {
            const partner = byId.get(feature.part)
            const made = partner ? build(partner) : null
            if (partner && made?.solid) {
              const move = between(part, partner)
              inputs = JSON.stringify([feature.mode, made.key, move])
              other = moved(made.solid, move)
            }
          }
          const body = feature.do === 'body' ? bodies(feature) : null
          if (body) inputs = `${feature.do === 'body' ? feature.mode : ''} ${body.key}`
          key = createHash('sha256').update(`${key}\n${inputs}`).digest('hex')
          const known = kept.get(key)
          // Taken out and put back, so that what is used stays longest.
          if (known) {
            kept.delete(key)
            kept.set(key, known)
          }
          solid = known ?? follow(solid, feature, {
            other: () => other,
            body: () => {
              if (!body) throw new Refused('damaged')
              return body.solid()
            }
          })
          if (!known) keep(key, solid)
        } catch (error) {
          if (!(error instanceof Refused)) throw error
          error.where.part ??= part.id
          error.where.step ??= step
          throw error
        }
      })
      running.delete(part.id)
      const made = { key, solid }
      done.set(part.id, made)
      return made
    }
    return (part) => build(part).solid
  }
}

/** Every part that shows, in its place. */
export function shownOf(parts: readonly CadPart[], build: (part: CadPart) => Solid | null, shifts: Shifts): Shown[] {
  const shown = parts.flatMap((part) => {
    if (!part.shown || part.features.length === 0) return []
    const solid = build(part)
    if (!solid) return []
    const [x, y, z] = shifts[part.id] ?? [0, 0, 0]
    const move = placeOf(part)
    return [{ part, solid: moved(solid, { ...move, shift: add(move.shift, vec(x, y, z)) }) }]
  })
  if (shown.length === 0) throw new Refused('empty')
  return shown
}

export function boxOfAll(shown: readonly Shown[]): Box {
  const boxes = shown.map(({ solid }) => boxOf(solid))
  const each = (pick: (box: Box) => number, choose: (...values: number[]) => number): number => choose(...boxes.map(pick))
  return {
    low: vec(each(({ low }) => low.x, Math.min), each(({ low }) => low.y, Math.min), each(({ low }) => low.z, Math.min)),
    high: vec(each(({ high }) => high.x, Math.max), each(({ high }) => high.y, Math.max), each(({ high }) => high.z, Math.max))
  }
}
export const diagonal = ({ low, high }: Box): number => size(sub(high, low))

/** Takes away what lies in front of a plane. */
export function cutOpen(shown: readonly Shown[], { axis, at, flip }: Cut): Shown[] {
  const box = boxOfAll(shown)
  if (!(box.low[axis] < at && at < box.high[axis])) throw new Refused('section-misses')
  const low = { ...vec(box.low.x - 1, box.low.y - 1, box.low.z - 1) }
  const high = { ...vec(box.high.x + 1, box.high.y + 1, box.high.z + 1) }
  const tool = flip ? block(low, { ...high, [axis]: at }) : block({ ...low, [axis]: at }, high)
  return shown.flatMap(({ part, solid }) => {
    const rest = combine(solid, tool, 'cut')
    return rest.facets.length > 0 && volumeOf(rest) > 1e-6 ? [{ part, solid: rest }] : []
  })
}
export const isCutFace = ({ normal, level }: { normal: { x: number; y: number; z: number }; level: number }, cut: Cut | null): boolean =>
  cut !== null && Math.abs(normal[cut.axis]) > 1 - 1e-9 && Math.abs(level * normal[cut.axis] - cut.at) < 1e-4
