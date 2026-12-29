import type { Profile } from '@shared/cad'
import { areaOf, type Spot } from './flat'
import { Builder, Refused, type Solid } from './solid'
import { piecesFor, type Surface } from './surface'
import { add, along, cross, NEAR, nth, times, vec, type Vec } from './vec'

/** One side of an outline: from its point to the next one, straight or as a piece of an arc. */
export interface Stroke {
  readonly from: Spot
  /** Pieces of one arc share this. */
  readonly arc: { readonly at: Spot; readonly radius: number } | null
}
export type Outline = readonly Stroke[]

const straight = (points: readonly Spot[]): Stroke[] => points.map((from) => ({ from, arc: null }))
/** Sines that come out exact at quarter turns, so that round things end in the planes they should. */
export function around(piece: number, pieces: number): { cos: number; sin: number } {
  const quarter = pieces / 4
  const turns = Math.floor(piece / quarter)
  const rest = piece - turns * quarter
  const angle = (rest / pieces) * 2 * Math.PI
  const [c, s] = rest === 0 ? [1, 0] : [Math.cos(angle), Math.sin(angle)]
  return [{ cos: c, sin: s }, { cos: -s, sin: c }, { cos: -c, sin: -s }, { cos: s, sin: -c }][((turns % 4) + 4) % 4] ?? { cos: 1, sin: 0 }
}

/** The outline of a profile, anticlockwise. */
export function outlineOf(profile: Profile): Outline {
  const [u, v] = profile.at ?? [0, 0]
  switch (profile.kind) {
    case 'circle': {
      const radius = profile.diameter / 2
      const [pieces, arc] = [piecesFor(radius), { at: { u, v }, radius }]
      return Array.from({ length: pieces }, (_, i) => {
        const { cos, sin } = around(i, pieces)
        return { from: { u: u + radius * cos, v: v + radius * sin }, arc }
      })
    }
    case 'path':
      return checked(profile.points.map(([x, y]) => ({ u: u + x, v: v + y })))
    case 'polygon': {
      const { sides, across } = profile
      const radius = across / 2 / Math.cos(Math.PI / sides)
      // A flat side points down, so hexagons lie the way they do on paper.
      const start = -Math.PI / 2 + Math.PI / sides
      return straight(Array.from({ length: sides }, (_, i) => {
        const angle = start + (2 * Math.PI * i) / sides
        return { u: u + radius * Math.cos(angle), v: v + radius * Math.sin(angle) }
      }))
    }
    default: {
      const [w, h] = [profile.width / 2, profile.height / 2]
      if (profile.kind === 'slot' && w <= h + NEAR) throw new Refused('slot-too-short')
      const radius = profile.kind === 'slot' ? h : (profile.corner ?? 0)
      if (radius > Math.min(w, h) + NEAR) throw new Refused('corner-too-large')
      if (radius < NEAR) return straight([{ u: u - w, v: v - h }, { u: u + w, v: v - h }, { u: u + w, v: v + h }, { u: u - w, v: v + h }])
      const pieces = piecesFor(radius)
      const strokes: Stroke[] = []
      for (const [corner, su, sv] of [[3, 1, -1], [0, 1, 1], [1, -1, 1], [2, -1, -1]] as const) {
        const arc = { at: { u: u + su * (w - radius), v: v + sv * (h - radius) }, radius }
        for (let i = 0; i <= pieces / 4; i++) {
          const { cos, sin } = around(i + (corner * pieces) / 4, pieces)
          strokes.push({ from: { u: arc.at.u + radius * cos, v: arc.at.v + radius * sin }, arc: i < pieces / 4 ? arc : null })
        }
      }
      // Without a straight part between two corners, one ends where the next begins.
      return strokes.filter(({ from, arc }, i) => arc || !same(from, nth(strokes, (i + 1) % strokes.length).from))
    }
  }
}
const same = (a: Spot, b: Spot): boolean => Math.hypot(a.u - b.u, a.v - b.v) < NEAR

/** An outline somebody drew. It must not cross or touch itself. */
function checked(points: readonly Spot[]): Outline {
  const kept = points.filter((p, i) => !same(p, nth(points, (i + 1) % points.length)))
  const area = kept.length < 3 ? 0 : areaOf(kept)
  if (Math.abs(area) < NEAR) throw new Refused('profile-crosses')
  const side = (a: Spot, b: Spot, c: Spot): number => {
    const twice = (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u)
    return Math.abs(twice) < NEAR * Math.hypot(b.u - a.u, b.v - a.v) ? 0 : Math.sign(twice)
  }
  const on = (a: Spot, b: Spot, c: Spot): boolean =>
    side(a, b, c) === 0 && c.u > Math.min(a.u, b.u) - NEAR && c.u < Math.max(a.u, b.u) + NEAR && c.v > Math.min(a.v, b.v) - NEAR && c.v < Math.max(a.v, b.v) + NEAR
  for (let i = 0; i < kept.length; i++) {
    const [a, b] = [nth(kept, i), nth(kept, (i + 1) % kept.length)]
    // The next side shares a corner, so it is only wrong when it goes straight back.
    const c = nth(kept, (i + 2) % kept.length)
    if (side(a, b, c) === 0 && (c.u - b.u) * (a.u - b.u) + (c.v - b.v) * (a.v - b.v) > 0) throw new Refused('profile-crosses')
    for (let j = i + 2; j < kept.length; j++) {
      if ((j + 1) % kept.length === i) continue
      const [d, e] = [nth(kept, j), nth(kept, (j + 1) % kept.length)]
      const crosses = side(a, b, d) * side(a, b, e) < 0 && side(d, e, a) * side(d, e, b) < 0
      if (crosses || on(a, b, d) || on(a, b, e) || on(d, e, a) || on(d, e, b)) throw new Refused('profile-crosses')
    }
  }
  return straight(area > 0 ? kept : kept.toReversed())
}

/** A flat outline in space, pushed out along `way`. `u × v` has to point along `way`. */
export function prism(outline: Outline, at: (spot: Spot) => Vec, way: Vec, distance: number): Solid {
  const builder = new Builder()
  const up = times(way, distance)
  const low = outline.map(({ from }) => at(from))
  const high = low.map((p) => add(p, up))
  builder.face({ kind: 'plane' }, low.toReversed())
  builder.face({ kind: 'plane' }, high)
  const surfaces = new Map<object, Surface>()
  outline.forEach(({ arc }, i) => {
    const j = (i + 1) % outline.length
    let surface: Surface = { kind: 'plane' }
    if (arc) {
      surface = surfaces.get(arc) ?? { kind: 'cylinder', origin: at(arc.at), axis: way, radius: arc.radius }
      surfaces.set(arc, surface)
    }
    builder.face(surface, [nth(low, i), nth(low, j), nth(high, j), nth(high, i)])
  })
  return builder.build()
}

/** Where something is turned: around `axis` through `origin`, starting on the side of `start`. */
export interface Spindle {
  origin: Vec
  axis: Vec
  start: Vec
}
/** Turns an outline around an axis. `u` is the distance from the axis, `v` goes along it. */
export function turned(outline: Outline, { origin, axis, start }: Spindle, angle = 360): Solid {
  if (outline.some(({ from }) => from.u < -NEAR)) throw new Refused('crosses-axis')
  const farthest = outline.reduce((most, { from }) => Math.max(most, from.u), 0)
  const pieces = piecesFor(farthest)
  const full = angle > 360 - 1e-9
  const beside = cross(axis, start)
  const count = full ? pieces : Math.ceil((angle / 360) * pieces - 1e-9)
  const ways = Array.from({ length: full ? count : count + 1 }, (_, i) => {
    const rad = (angle * Math.PI) / 180
    const { cos, sin } = !full && i === count && angle % 90 !== 0 ? { cos: Math.cos(rad), sin: Math.sin(rad) } : around(!full && i === count ? (angle / 360) * pieces : i, pieces)
    return add(times(start, cos), times(beside, sin))
  })
  const at = ({ u, v }: Spot, way: Vec): Vec => along(along(origin, axis, v), way, u < NEAR ? 0 : u)

  const builder = new Builder()
  const surfaces = new Map<object, Surface>()
  // The outline runs anticlockwise with u to the right. Whether its left side is outside depends on the way it turns,
  // and here u × v points against the turn, so that its first face looks back.
  outline.forEach(({ from, arc }, i) => {
    const to = nth(outline, (i + 1) % outline.length).from
    if (from.u < NEAR && to.u < NEAR) return
    let surface: Surface
    if (arc) {
      const center = along(origin, axis, arc.at.v)
      surface = surfaces.get(arc) ?? (arc.at.u < NEAR
        ? { kind: 'sphere', origin: center, radius: arc.radius }
        : { kind: 'torus', origin: center, axis, radius: arc.at.u, minor: arc.radius })
      surfaces.set(arc, surface)
    } else if (Math.abs(from.v - to.v) < NEAR) surface = { kind: 'plane' }
    else if (Math.abs(from.u - to.u) < NEAR) surface = { kind: 'cylinder', origin, axis, radius: from.u }
    else {
      const slope = (to.u - from.u) / (to.v - from.v)
      surface = { kind: 'cone', origin: along(origin, axis, from.v - from.u / slope), axis, slope }
    }
    for (let k = 0; k < count; k++) {
      const [a, b] = [nth(ways, k), nth(ways, (k + 1) % ways.length)]
      builder.face(surface, [at(from, a), at(from, b), at(to, b), at(to, a)])
    }
  })
  if (!full) {
    builder.face({ kind: 'plane' }, outline.map(({ from }) => at(from, start)))
    builder.face({ kind: 'plane' }, outline.map(({ from }) => at(from, nth(ways, count))).toReversed())
  }
  return builder.build()
}

/** A closed outline of straight sides, for tools. */
export const sides = (points: readonly [number, number][]): Outline => straight(points.map(([u, v]) => ({ u, v })))

export function block(low: Vec, high: Vec): Solid {
  const points = [{ u: low.x, v: low.y }, { u: high.x, v: low.y }, { u: high.x, v: high.y }, { u: low.x, v: high.y }]
  return prism(straight(points), ({ u, v }) => vec(u, v, low.z), vec(0, 0, 1), high.z - low.z)
}
/** Everything on one side of a plane, as far as it matters: `reach` in each direction. */
export function halfSpace(at: Vec, out: Vec, reach: number, start: Vec): Solid {
  const side = cross(out, start)
  const place = ({ u, v }: Spot): Vec => along(along(at, start, u), side, v)
  return prism(straight([{ u: -reach, v: -reach }, { u: reach, v: -reach }, { u: reach, v: reach }, { u: -reach, v: reach }]), place, out, reach)
}
