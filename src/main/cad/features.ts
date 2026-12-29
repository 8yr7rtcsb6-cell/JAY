import type { Axis, CadPart, Feature, FeatureOf, Join, Side } from '@shared/cad'
import { combine, gather } from './boolean'
import { volumeOf } from './facts'
import { hollowed } from './hollow'
import { roundEdges } from './rounding'
import { outlineOf, prism, sides, turned, type Spindle } from './shapes'
import { boxOf, moved, Refused, type Solid } from './solid'
import { Finder } from './tree'
import { add, after, along, back, dot, flipped, moveOf, size, sub, times, vec, type Box, type Move, type Vec } from './vec'

const TINY = 1e-6
const [X, Y, Z] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)]

/** What a feature may ask for besides its own numbers. */
export interface Around {
  /** Another part's body, seen from this part. Null when there is none. */
  other: (id: string) => Solid | null
  /** The body behind an imported part. */
  body: (feature: FeatureOf<'body'>) => Solid
}

export function merged(solid: Solid | null, tool: Solid, mode: Join): Solid {
  if (mode === 'add' && !solid) return tool
  if (!solid) throw new Refused('nothing-there')
  const result = combine(solid, tool, mode)
  if (result.facets.length === 0) throw new Refused('nothing-left')
  const volume = volumeOf(result)
  if (volume < TINY) throw new Refused('nothing-left')
  if (mode === 'cut' && Math.abs(volume - volumeOf(solid)) < TINY) throw new Refused('misses')
  return result
}

/** Turns (u, v) into a place, `from` away from the plane. The outline is turned around where that would mirror it. */
const PLANES = {
  top: { at: (u: number, v: number, w: number) => vec(u, v, w), way: Z, mirrored: false },
  front: { at: (u: number, v: number, w: number) => vec(u, w, v), way: Y, mirrored: true },
  right: { at: (u: number, v: number, w: number) => vec(w, u, v), way: X, mirrored: false }
} as const

function extrude(solid: Solid | null, { plane, distance, profile, offset = 0, both, mode }: FeatureOf<'extrude'>): Solid {
  const { at, way, mirrored } = PLANES[plane]
  const start = offset - (both ? distance / 2 : 0)
  const outline = outlineOf(profile)
  // Pushed the other way from the far end, a mirrored outline comes out right.
  const body = mirrored
    ? prism(outline, ({ u, v }) => at(u, v, start + distance), flipped(way), distance)
    : prism(outline, ({ u, v }) => at(u, v, start), way, distance)
  return merged(solid, body, mode)
}

const ORIGIN = vec(0, 0, 0)
const SPINDLES: Record<Axis, Spindle> = {
  x: { origin: ORIGIN, axis: X, start: Z },
  y: { origin: ORIGIN, axis: Y, start: X },
  z: { origin: ORIGIN, axis: Z, start: X }
}

/** Where a tool comes from, and how (u, v) on that side becomes a place. */
export const SIDE_INFO: Record<Side, { out: Vec; spot: (box: Box, u: number, v: number) => Vec }> = {
  top: { out: Z, spot: ({ high }, u, v) => vec(u, v, high.z) },
  bottom: { out: flipped(Z), spot: ({ low }, u, v) => vec(u, v, low.z) },
  front: { out: flipped(Y), spot: ({ low }, u, v) => vec(u, low.y, v) },
  back: { out: Y, spot: ({ high }, u, v) => vec(u, high.y, v) },
  left: { out: flipped(X), spot: ({ low }, u, v) => vec(low.x, u, v) },
  right: { out: X, spot: ({ high }, u, v) => vec(high.x, u, v) }
}

function hole(solid: Solid | null, step: FeatureOf<'hole'>): Solid {
  if (!solid) throw new Refused('nothing-there')
  const { out, spot } = SIDE_INFO[step.side]
  const box = boxOf(solid)
  const through = size(sub(box.high, box.low)) + 1
  const radius = step.diameter / 2
  const wide = (step.headDiameter ?? 0) / 2
  const head = step.head ?? 'plain'
  if (head !== 'plain' && wide <= radius + TINY) throw new Refused('head-too-small')
  const finder = new Finder(solid)
  const way = flipped(out)
  // Circles start at the same angle everywhere, so that holes and rods of one size fit exactly.
  const start = Math.abs(out.x) > 0.5 ? Y : X
  const drills = step.points.map(([u, v]) => {
    const outside = spot(box, u, v)
    const hit = finder.first(add(outside, out), way)
    // Nothing on the middle line means there is a hole already, which this one makes larger.
    const touched = hit && hit.distance <= through + 1
    const surface = touched ? along(add(outside, out), way, hit.distance) : outside
    const above = Math.max(0, dot(sub(outside, surface), out)) + 1
    const depth = step.depth ?? through
    const outline: [number, number][] = [[0, -above], [head === 'plain' ? radius : wide, -above]]
    if (head === 'counterbore') {
      const deep = step.headDepth ?? 0
      outline.push([wide, deep])
      if (depth > deep) outline.push([radius, deep], [radius, depth], [0, depth])
      else outline.push([0, deep])
    } else if (head === 'countersink') {
      const deep = wide - radius
      outline.push([wide, 0], [radius, deep])
      if (depth > deep) outline.push([radius, depth], [0, depth])
      else outline.push([0, deep])
    } else outline.push([radius, depth], [0, depth])
    const drill = turned(sides(outline), { origin: surface, axis: way, start })
    if (!touched && volumeOf(combine(solid, drill, 'overlap')) < TINY) throw new Refused('hole-misses')
    return drill
  })
  return merged(solid, gather(drills), 'cut')
}

const AXES: Record<Axis, Vec> = { x: X, y: Y, z: Z }
function mirror(solid: Solid | null, { axis, at = 0, alone }: FeatureOf<'mirror'>): Solid {
  if (!solid) throw new Refused('nothing-there')
  const way = AXES[axis]
  const move: Move = {
    rows: [vec(axis === 'x' ? -1 : 1, 0, 0), vec(0, axis === 'y' ? -1 : 1, 0), vec(0, 0, axis === 'z' ? -1 : 1)],
    shift: times(way, 2 * at)
  }
  const image = moved(solid, move)
  return alone ? image : merged(solid, image, 'add')
}

function repeat(solid: Solid | null, step: FeatureOf<'repeat'>): Solid {
  if (!solid) throw new Refused('nothing-there')
  const { axis, count, way } = step
  const copies = Array.from({ length: count }, (_, i): Solid => {
    if (i === 0) return solid
    if (way === 'line') return moved(solid, { ...moveOf([0, 0, 0], [0, 0, 0]), shift: times(AXES[axis], i * (step.spacing ?? 0)) })
    const angle = step.angle ?? 360
    // Around a full circle the last one would land on the first.
    const each = angle >= 360 ? 360 / count : angle / (count - 1)
    const turnBy = moveOf([0, 0, 0], AXIS_LIST.map((entry) => (entry === axis ? i * each : 0)))
    const [a, b] = step.at ?? [0, 0]
    const middle = axis === 'x' ? vec(0, a, b) : axis === 'y' ? vec(a, 0, b) : vec(a, b, 0)
    return moved(solid, { rows: turnBy.rows, shift: sub(middle, vec(dot(turnBy.rows[0], middle), dot(turnBy.rows[1], middle), dot(turnBy.rows[2], middle))) })
  })
  return gather(copies)
}
const AXIS_LIST: readonly Axis[] = ['x', 'y', 'z']

export function follow(solid: Solid | null, feature: Feature, around: Around): Solid {
  switch (feature.do) {
    case 'extrude':
      return extrude(solid, feature)
    case 'revolve':
      return merged(solid, turned(outlineOf(feature.profile), SPINDLES[feature.axis], feature.angle), feature.mode)
    case 'hole':
      return hole(solid, feature)
    case 'fillet':
    case 'chamfer':
      if (!solid) throw new Refused('nothing-there')
      return roundEdges(solid, feature)
    case 'hollow':
      if (!solid) throw new Refused('nothing-there')
      return hollowed(solid, feature)
    case 'mirror':
      return mirror(solid, feature)
    case 'repeat':
      return repeat(solid, feature)
    case 'combine': {
      const tool = around.other(feature.part)
      if (!tool) throw new Refused('part-gone')
      return merged(solid, tool, feature.mode)
    }
    case 'body':
      return merged(solid, around.body(feature), feature.mode)
  }
}

export const placeOf = ({ position, rotation }: Pick<CadPart, 'position' | 'rotation'>): Move => moveOf(position, rotation)
/** From one part's own view into another's. */
export const between = (own: CadPart, other: CadPart): Move => after(back(placeOf(own)), placeOf(other))
