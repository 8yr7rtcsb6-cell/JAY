import type { Curve, Sheet } from './curves'
import { nested, type Spot } from './flat'
import { heightOf, settleOn } from './skin'
import { Refused, trace, type Builder, type Facet } from './solid'
import { FINE, onto, piecesFor } from './surface'
import { dot, gap, gapToLine, nth, size, sub, type Vec } from './vec'

/**
 * Cuts faces from a file into JAY's flat facets. Each face gets a net of lines, and every edge is divided once, where it
 * crosses the nets of both its faces. So the facets on its two sides share their corners, and the body has no gaps.
 */

export interface RawEdge {
  start: Vec
  end: Vec
  curve: Curve
  /** Runs the way the curve does. */
  forwards: boolean
}
export interface RawFace {
  sheet: Sheet
  /** The facets look the way the sheet's normal does. */
  outward: boolean
  /** Seen from where the sheet's normal points, the face is on the left of each loop. */
  loops: { edge: RawEdge; forwards: boolean }[][]
}

/** Places this close to a line of a net count as on it. Files are often no more exact than this. */
const SNAP = 2e-5
const TURN = 2 * Math.PI
const MOST_MARKS = 20_000

/** The lines of a net in one direction. Counting along it, line 0 is the first one. */
interface Lines {
  values: readonly number[]
  period: number | null
}

interface Net {
  sheet: Sheet
  /** How exactly the edges of the face lie on it. */
  room: number
  u: Lines
  v: Lines
}

function countAt({ values, period }: Lines, value: number, room: number): number {
  const [first, last] = [nth(values, 0), nth(values, values.length - 1)]
  let at = value
  if (period !== null) at = first + ((((value - first) % period) + period) % period)
  let [low, high] = [0, values.length - 1]
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (at < nth(values, middle)) high = middle
    else low = middle
  }
  const [a, b] = [nth(values, low), nth(values, high)]
  const count = at - a <= room ? low : b - at <= room ? high : low + (at - a) / (b - a)
  if (period !== null && count >= values.length - 1) return 0
  // Outside of all lines everything belongs to the first or last row, which reaches far enough.
  return at < first ? 0 : at > last ? values.length - 1 : count
}
const valueAt = ({ values }: Lines, count: number): number => {
  const low = Math.min(values.length - 2, Math.floor(count))
  return nth(values, low) + (count - low) * (nth(values, low + 1) - nth(values, low))
}

export function meshFaces(faces: readonly RawFace[], builder: Builder, pause: () => void): void {
  const beside = new Map<RawEdge, RawFace[]>()
  for (const face of faces) for (const { edge } of face.loops.flat()) beside.set(edge, [...(beside.get(edge) ?? []), face])
  const nets = netsOf(faces)
  const facetOf = planes(faces)

  // A corner goes to where all its surfaces meet. That makes planes truly flat again after rounded numbers in a file.
  const corners = new Map<string, Facet[]>()
  const keyOf = (p: Vec): string => `${p.x},${p.y},${p.z}`
  for (const [edge, own] of beside) {
    for (const p of [edge.start, edge.end]) corners.set(keyOf(p), [...new Set([...(corners.get(keyOf(p)) ?? []), ...own.map(facetOf)])])
  }
  const settled = new Map<string, Vec>()
  const settledOf = (p: Vec): Vec => {
    const known = settled.get(keyOf(p))
    if (known) return known
    const made = pulled(p, corners.get(keyOf(p)) ?? [])
    settled.set(keyOf(p), made)
    return made
  }

  const divided = new Map<RawEdge, Vec[]>()
  for (const [edge, own] of beside) {
    pause()
    const inner = divide(edge, [...new Set(own.map((face) => nets.get(face)).filter((net) => net !== undefined))])
    const all = [...new Set(own.map(facetOf))]
    divided.set(edge, [settledOf(edge.start), ...inner.map((p) => pulled(p, all)), settledOf(edge.end)])
  }
  for (const face of faces) {
    pause()
    const net = nets.get(face)
    if (net) meshRound(face, net, divided, builder)
    else meshFlat(face, divided, builder)
  }
}

function pulled(p: Vec, facets: readonly Facet[]): Vec {
  const known = facets.filter(({ surface }) => surface.kind !== 'other')
  let at = p
  for (let i = 0; i < 8; i++) at = settleOn(at, known.map((facet) => heightOf(facet, at)))
  return gap(at, p) < 0.02 ? at : p
}

/** For each face, a facet that stands for its surface. */
function planes(faces: readonly RawFace[]): (face: RawFace) => Facet {
  const made = new Map<RawFace, Facet>()
  for (const face of faces) {
    const { sheet } = face
    const o = sheet.surface.kind === 'plane' ? sheet.at(0, 0) : null
    let normal = { x: 0, y: 0, z: 1 }
    let level = 0
    if (o) {
      const [a, b] = [sub(sheet.at(1, 0), o), sub(sheet.at(0, 1), o)]
      normal = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
      const far = size(normal)
      const clean = (value: number): number => (Math.abs(value / far) < 1e-9 ? 0 : Math.abs(value / far) > 1 - 1e-12 ? Math.sign(value) : value / far)
      normal = { x: clean(normal.x), y: clean(normal.y), z: clean(normal.z) }
      level = dot(normal, o)
    }
    made.set(face, { surface: sheet.surface, normal, level, loops: [] })
  }
  return (face) => {
    const facet = made.get(face)
    if (!facet) throw new Error('A face has no plane')
    return facet
  }
}

/** Round faces around one axis share their lines, so that they meet corner to corner. */
function netsOf(faces: readonly RawFace[]): Map<RawFace, Net> {
  interface Group {
    origin: Vec
    axis: Vec
    farthest: number
    /** A direction from the axis towards a corner of the file. */
    towards: Vec | null
  }
  const groups: Group[] = []
  const groupOf = new Map<RawFace, Group>()
  for (const face of faces) {
    const { sheet, loops } = face
    if (sheet.pieces.u !== 'round') continue
    const { surface } = sheet
    if (surface.kind === 'plane' || surface.kind === 'other') continue
    const [a, b] = [sheet.at(0, 1), sheet.at(Math.PI, 1)]
    const { origin } = surface
    const axis = surface.kind === 'sphere' ? wayOfPole(sheet, origin) : surface.axis
    const off = (p: Vec): Vec => {
      const way = sub(p, origin)
      const up = dot(way, axis)
      return { x: way.x - axis.x * up, y: way.y - axis.y * up, z: way.z - axis.z * up }
    }
    const ends = loops.flat().flatMap(({ edge }) => [edge.start, edge.end])
    const farthest =
      surface.kind === 'cylinder' ? surface.radius : surface.kind === 'sphere' ? surface.radius : surface.kind === 'torus' ? surface.radius + surface.minor
        : ends.reduce((most, p) => Math.max(most, size(off(p))), gap(a, b) / 2e6)
    const corner = ends.map(off).find((way) => size(way) > 1e-3) ?? null
    let group = groups.find((entry) => Math.abs(dot(entry.axis, axis)) > 1 - 1e-12 && size(off(entry.origin)) < 1e-6)
    if (!group) groups.push((group = { origin, axis, farthest, towards: corner }))
    group.farthest = Math.max(group.farthest, farthest)
    group.towards ??= corner
    groupOf.set(face, group)
  }

  const nets = new Map<RawFace, Net>()
  for (const face of faces) {
    const { sheet, loops } = face
    const { pieces, ranges, periods, tips } = sheet
    if (!pieces.u && !pieces.v) continue
    const group = groupOf.get(face)
    const round = (start: number, count: number, turn: number): number[] => Array.from({ length: count + 1 }, (_, i) => start + (turn * i) / count)
    const { surface } = sheet
    let us: readonly number[]
    if (pieces.u === 'round') {
      const count = piecesFor(group?.farthest ?? 1)
      const to = group?.towards
      const p = surface.kind === 'plane' || surface.kind === 'other' || !to ? null : { x: surface.origin.x + to.x, y: surface.origin.y + to.y, z: surface.origin.z + to.z }
      // The first line is less than one step away from zero, which keeps the numbers small.
      const step = TURN / count
      us = round(p ? sheet.of(p).u % step : 0, count, TURN)
    } else us = pieces.u ?? [0, 1]
    let vs: readonly number[]
    if (pieces.v === 'round') {
      const radius = surface.kind === 'torus' ? surface.minor : surface.kind === 'sphere' ? surface.radius : 1
      const count = piecesFor(radius)
      vs = surface.kind === 'sphere' ? round(-Math.PI / 2, count / 2, Math.PI) : round(0, count, TURN)
    } else if (pieces.v) vs = pieces.v
    else {
      // As far as the edges go, and to the tip of a cone.
      const heights = loops.flat().flatMap(({ edge }) => [edge.start, edge.end, ...inner(edge)]).map((p) => sheet.of(p).v)
      const [low, high] = [heights.reduce((a, b) => Math.min(a, b), Infinity) - 1, heights.reduce((a, b) => Math.max(a, b), -Infinity) + 1]
      if (!Number.isFinite(low + high)) throw new Refused('damaged-step')
      const tip = tips[0]
      vs = tip === undefined ? [low, high] : high - 1 > tip + SNAP ? [tip, high] : [low, tip]
    }
    nets.set(face, { sheet, room: roomOf(face), u: { values: us, period: periods[0] }, v: { values: vs, period: ranges[1] && !periods[1] ? null : periods[1] } })
  }
  return nets
}
const wayOfPole = (sheet: Sheet, origin: Vec): Vec => {
  const p = sub(sheet.at(0, Math.PI / 2), origin)
  const far = size(p)
  return { x: p.x / far, y: p.y / far, z: p.z / far }
}
/** Some places on an edge between its ends. */
function inner(edge: RawEdge): Vec[] {
  const [from, to] = spanOf(edge)
  return edge.curve.stops(from, to).map(edge.curve.at)
}

/** Freeform faces and their edges are often only fitted to each other, a hundredth of a millimetre apart. */
function roomOf({ sheet, loops }: RawFace): number {
  if (sheet.surface.kind !== 'other') return SNAP
  const off = loops.flat().flatMap(({ edge }) => {
    const places = inner(edge)
    return [edge.start, edge.end, ...places.filter((_, i) => i % Math.ceil(places.length / 24) === 0)]
  }).reduce((most, p) => {
    const { u, v } = sheet.of(p)
    return Math.max(most, gap(sheet.at(u, v), p))
  }, 0)
  return Math.min(0.02, Math.max(SNAP, 3 * off))
}

/** From where to where an edge goes on its curve. The second number is the larger one when it runs forwards. */
function spanOf({ curve, start, end, forwards }: RawEdge): [number, number] {
  const { period, range } = curve
  const whole = gap(start, end) < 1e-7
  let [a, b] = [curve.of(start), curve.of(end)]
  if (period !== null) {
    if (whole) return forwards ? [a, a + period] : [a, a - period]
    const room = period * 1e-9
    if (forwards && b <= a + room) b += period
    if (!forwards && b >= a - room) b -= period
  } else if (whole && range) return forwards ? [range[0], range[1]] : [range[1], range[0]]
  return [a, b]
}

/** The places between the two ends of an edge where it has to be divided. */
function divide(edge: RawEdge, nets: readonly Net[]): Vec[] {
  const { curve, start, end } = edge
  const [from, to] = spanOf(edge)
  const room = nets.reduce((most, net) => Math.max(most, net.room), SNAP)
  const { period, range } = curve
  const at = (t: number): Vec => (period !== null && range ? curve.at(range[0] + ((((t - range[0]) % period) + period) % period)) : curve.at(t))
  interface Mark {
    t: number
    p: Vec
    /** Where it is on each net, in lines. */
    counts: [number, number][]
    /** The same, but exactly on a line when it is only next to one. */
    near: [number, number][]
  }
  let marks = 0
  const mark = (t: number, p = at(t)): Mark => {
    // An edge that doesn't keep to its face crosses the same lines again and again.
    if (++marks > MOST_MARKS) throw new Refused('unread-solids')
    const spots = nets.map(({ sheet }) => sheet.of(p))
    const counted = (some: number): [number, number][] => nets.map(({ sheet, u, v }, i) => {
      const spot = nth(spots, i)
      // A tip is on every line of `u` at once, so it is between none of them.
      const atTip = sheet.tips.some((tip) => Math.abs(spot.v - tip) * nth(sheet.scale, 1) < room)
      const [longU, longV] = sheet.scale
      return [atTip ? NaN : countAt(u, spot.u, some / longU), countAt(v, spot.v, some / longV)]
    })
    return { t, p, counts: counted(0), near: counted(room) }
  }
  const [first, last] = [mark(from, start), mark(to, end)]
  const ways = nets.flatMap(({ sheet, u, v }, net) =>
    ([u, v] as const).map((lines, side) => {
      const spots = sheet.pieces[side === 0 ? 'u' : 'v'] !== null
      return { net, side: side as 0 | 1, lines, count: lines.values.length - 1, spots }
    }).filter(({ spots }) => spots)
  )
  /** The first line between two places close to each other, as a function that is zero there. */
  const crossing = (a: Mark, b: Mark): ((mark: Mark) => number) | null => {
    for (const { net, side, lines, count } of ways) {
      const x = nth(a.near, net)[side]
      let y = nth(b.near, net)[side]
      if (Number.isNaN(x + y)) continue
      if (lines.period !== null) y += count * Math.round((x - y) / count)
      const [low, high] = [Math.min(x, y), Math.max(x, y)]
      let line = Math.floor(low + 1e-9) + 1
      if (line >= high - 1e-9) continue
      // From the middle one, a long way with many lines is divided evenly.
      const lastLine = Math.ceil(high - 1e-9) - 1
      line = (line + lastLine) >> 1
      return (mark) => {
        const value = nth(mark.counts, net)[side] - line
        return lines.period !== null ? value - count * Math.round(value / count) : value
      }
    }
    return null
  }
  /** Where a line is met between two places. It takes the straight way there and tries again, a few times. */
  const meeting = (a: Mark, b: Mark, line: (mark: Mark) => number): Mark => {
    let [low, high, f, g] = [a, b, line(a), line(b)]
    if (Math.sign(f) === Math.sign(g)) return mark((a.t + b.t) / 2)
    for (let i = 0; i < 40; i++) {
      const share = i % 4 === 3 ? 0.5 : Math.min(0.999, Math.max(0.001, f / (f - g)))
      const next = mark(low.t + (high.t - low.t) * share)
      const h = line(next)
      if (Math.abs(h) < 1e-13 || Math.abs(high.t - low.t) < 1e-15 * Math.max(1, Math.abs(high.t))) return next
      if (Math.sign(h) === Math.sign(f)) {
        if (Math.sign(h) === Math.sign(f) && low !== a) g /= 2
        ;[low, f] = [next, h]
      } else {
        if (high !== b) f /= 2
        ;[high, g] = [next, h]
      }
    }
    return high
  }
  const found: Mark[] = []
  const refine = (a: Mark, b: Mark, depth: number): void => {
    if (depth > 40 || gap(a.p, b.p) < room / 2) return
    const line = crossing(a, b)
    if (line) {
      const hit = meeting(a, b, line)
      const early = gap(hit.p, a.p) < room
      const late = gap(hit.p, b.p) < room
      if (!early) refine(a, late ? b : hit, depth + 1)
      if (!early && !late) found.push(hit)
      if (!late) refine(early ? a : hit, b, depth + 1)
      return
    }
    const half = mark((a.t + b.t) / 2)
    const off = Math.max(gapToLine(half.p, a.p, b.p), gapToLine(at(a.t + (b.t - a.t) * 0.3), a.p, b.p))
    // On large circles the pieces are longer, as everywhere in the engine.
    if (off <= Math.max(FINE * 1.1, gap(a.p, b.p) * 0.0045)) return
    refine(a, half, depth + 1)
    found.push(half)
    refine(half, b, depth + 1)
  }
  // Looked at in short steps, because a full circle starts and ends on the same line.
  const stops = [first, ...curve.stops(Math.min(from, to), Math.max(from, to)).map((t) => mark(t)), last]
  if (from > to) stops.splice(1, stops.length - 2, ...stops.slice(1, -1).reverse())
  if (stops.length === 2 || nets.length === 0) {
    if (stops.length === 2) refine(first, last, 0)
    else coarse(stops)
  } else coarse(stops)
  return found.map(({ p }) => p)

  /** Leaves out the steps themselves where the lines of the nets divide the curve finely enough. */
  function coarse(marks: Mark[]): void {
    const crossed: Mark[] = [first]
    for (let i = 0; i + 1 < marks.length; i++) {
      const before = found.length
      cross(nth(marks, i), nth(marks, i + 1), 0)
      crossed.push(...found.splice(before))
    }
    crossed.push(last)
    const kept = crossed.filter((entry, i) => i === 0 || i === crossed.length - 1 || (gap(entry.p, nth(crossed, i - 1).p) > room / 2 && gap(entry.p, last.p) > room / 2))
    for (let i = 0; i + 1 < kept.length; i++) {
      const [a, b] = [nth(kept, i), nth(kept, i + 1)]
      if (i > 0) found.push(a)
      const between = marks.filter(({ t }) => (from < to ? t > a.t && t < b.t : t < a.t && t > b.t))
      const straight = between.every(({ p }) => gapToLine(p, a.p, b.p) <= Math.max(FINE * 1.1, gap(a.p, b.p) * 0.0045))
      if (straight) refine(a, b, 0)
      else {
        const all = [a, ...between.filter((entry) => gap(entry.p, a.p) > room && gap(entry.p, b.p) > room), b]
        all.slice(1).forEach((next, k) => {
          if (k > 0) found.push(nth(all, k))
          refine(nth(all, k), next, 0)
        })
      }
    }
  }
  function cross(a: Mark, b: Mark, depth: number): void {
    const line = depth < 40 && gap(a.p, b.p) > room ? crossing(a, b) : null
    if (!line) return
    const high = meeting(a, b, line)
    if (gap(high.p, a.p) > room) {
      cross(a, high, depth + 1)
      found.push(high)
    }
    if (gap(high.p, b.p) > room) cross(high, b, depth + 1)
  }
}

type Divided = ReadonlyMap<RawEdge, Vec[]>
const placesOf = (divided: Divided, { edge, forwards }: { edge: RawEdge; forwards: boolean }): Vec[] => {
  const places = divided.get(edge) ?? []
  return forwards ? places : places.toReversed()
}

function meshFlat({ sheet, loops, outward }: RawFace, divided: Divided, builder: Builder): void {
  const rings = loops.map((loop) => loop.flatMap((side) => placesOf(divided, side).slice(0, -1))).filter((ring) => ring.length >= 3)
  const spots = rings.map((ring) => ring.map((p): Spot => sheet.of(p)))
  // The outside runs the wrong way in some files. It is the one with the largest area.
  for (const { outside, holes } of nested(spots)) {
    const face = [nth(rings, outside), ...holes.map((hole) => nth(rings, hole))]
    builder.face(sheet.surface, ...(outward ? face : face.map((ring) => ring.toReversed())))
  }
}

interface Way {
  from: { u: number; v: number; p: Vec }
  to: { u: number; v: number; p: Vec }
}

function meshRound({ loops, outward }: RawFace, { sheet, room, u: us, v: vs }: Net, divided: Divided, builder: Builder): void {
  const [columns, rows] = [us.values.length - 1, vs.values.length - 1]
  const at = (u: number, v: number): Vec => {
    const p = sheet.at(valueAt(us, u), valueAt(vs, v))
    return sheet.surface.kind === 'other' ? p : onto(sheet.surface, p)
  }
  const [roomU, roomV] = [room / nth(sheet.scale, 0), room / nth(sheet.scale, 1)]
  const tipRows = sheet.tips.map((tip) => vs.values.indexOf(tip)).filter((row) => row === 0 || row === rows)
  const isTip = (v: number): boolean => tipRows.includes(v)
  const spotOf = (p: Vec): { u: number; v: number; p: Vec } => {
    const { u, v } = sheet.of(p)
    // Near the tip of a cone or the pole of a ball, a small step is a large angle.
    const row = countAt(vs, v, roomV)
    const reach = sheet.surface.kind === 'cone' ? Math.abs(v * sheet.surface.slope) : sheet.surface.kind === 'sphere' ? Math.max(1e-9, Math.cos(v)) : 1
    return { u: countAt(us, u, Math.min(roomU / Math.max(reach, 1e-9), 1e-3 * Math.abs(nth(us.values, 1) - nth(us.values, 0)))), v: row, p }
  }

  // An edge that a face has on both sides only cuts it open. JAY's faces go all the way round without.
  const ways: Way[] = []
  for (const loop of loops) {
    const twice = new Set(loop.filter(({ edge, forwards }) => loop.some((other) => other.edge === edge && other.forwards !== forwards)).map(({ edge }) => edge))
    const sides = loop.filter(({ edge }) => !twice.has(edge)).map((side) => placesOf(divided, side).map(spotOf))
    sides.forEach((spots, i) => {
      for (let k = 0; k + 1 < spots.length; k++) {
        const [a, b] = [nth(spots, k), nth(spots, k + 1)]
        // At a tip every angle is the same place, so the one next to it counts.
        const from = isTip(a.v) ? { ...a, u: b.u } : a
        const to = isTip(b.v) ? { ...b, u: a.u } : b
        if (!isTip(a.v) || !isTip(b.v)) ways.push({ from, to })
      }
      const next = nth(sides, (i + 1) % sides.length)
      const [last, before] = [nth(spots, spots.length - 1), spots[spots.length - 2]]
      const [first, second] = [nth(next, 0), next[1]]
      if (isTip(last.v) && isTip(first.v) && before && second) ways.push(...aroundTip(last.p, last.v, before.u, second.u))
    })
  }
  /** Along the line that is only one place, with the face on the left. */
  function aroundTip(p: Vec, v: number, from: number, to: number): Way[] {
    const sign = v === 0 ? 1 : -1
    const made: Way[] = []
    let left = (to - from) * sign
    if (us.period !== null && left <= 1e-9) left += columns
    let u = from
    while (left > 1e-9) {
      const line = sign > 0 ? Math.floor(u + 1e-9) + 1 : Math.ceil(u - 1e-9) - 1
      const step = Math.min(left, Math.abs(line - u))
      const next = step === left ? u + sign * step : line
      made.push({ from: { u: wrapped(u), v, p }, to: { u: wrapped(next), v, p } })
      u = next
      left -= step
    }
    return made
  }
  function wrapped(u: number): number {
    if (us.period === null) return u
    const count = ((u % columns) + columns) % columns
    return count
  }

  /** Counted from the first line of a cell. */
  const local = (count: number, cell: number, many: number, period: number | null): number => (period !== null && count < cell - 0.5 ? count + many : count) - cell
  /** Which cell a piece belongs to. On a line it is the one on its left. */
  const cellOf = (a: number, b: number, many: number, period: number | null, leftIsUp: boolean): number => {
    let other = b
    if (period !== null) other += many * Math.round((a - b) / many)
    const middle = (a + other) / 2
    let cell = Math.floor(middle)
    if (a === other && Number.isInteger(a)) cell = leftIsUp ? a : a - 1
    if (period !== null) return ((cell % many) + many) % many
    return Math.min(many - 1, Math.max(0, cell))
  }
  const turned = (a: number, b: number, many: number, period: number | null): number => {
    const way = b - a
    return period !== null ? way - many * Math.round(way / many) : way
  }

  interface Piece {
    from: Spot & { p: Vec }
    to: Spot & { p: Vec }
  }
  const cells = new Map<number, Piece[]>()
  /** Pieces on the rim of a cell that belong to its neighbour: outside of the face, seen from here. */
  const closed = new Map<number, Set<string>>()
  /** Places on each line of the net. */
  const onU = new Map<number, Map<number, Vec>>()
  const onV = new Map<number, Map<number, Vec>>()
  const note = (lines: Map<number, Map<number, Vec>>, line: number, along: number, p: Vec): void => {
    const there = lines.get(line) ?? new Map<number, Vec>()
    lines.set(line, there.set(along, p))
  }
  const wrapRow = (v: number): number => (vs.period !== null ? v % rows : v)
  for (const { from, to } of ways) {
    for (const { u, v, p } of [from, to]) {
      if (Number.isInteger(u)) note(onU, wrapped(u), v, p)
      if (Number.isInteger(v)) note(onV, wrapRow(v), wrapped(u), p)
    }
    const [du, dv] = [turned(from.u, to.u, columns, us.period), turned(from.v, to.v, rows, vs.period)]
    if (du === 0 && dv === 0) continue
    const column = cellOf(from.u, to.u, columns, us.period, dv < 0)
    const row = cellOf(from.v, to.v, rows, vs.period, du > 0)
    const key = row * columns + column
    const piece = {
      from: { u: local(from.u, column, columns, us.period), v: local(from.v, row, rows, vs.period), p: from.p },
      to: { u: local(to.u, column, columns, us.period), v: local(to.v, row, rows, vs.period), p: to.p }
    }
    const there = cells.get(key)
    if (there) there.push(piece)
    else cells.set(key, [piece])
    // The same piece seen from the cell behind the line.
    const across = du === 0 && Number.isInteger(from.u) ? (dv < 0 ? column - 1 : column + 1) : du !== 0 && dv === 0 && Number.isInteger(from.v) ? null : undefined
    if (across === undefined) continue
    const [c, r] = across === null ? [column, du > 0 ? row - 1 : row + 1] : [across, row]
    const other = (vs.period !== null ? (r + rows) % rows : r) * columns + (us.period !== null ? (c + columns) % columns : c)
    const marks = closed.get(other) ?? new Set<string>()
    // On that cell's rim it runs clockwise.
    const side = across === null ? (du > 0 ? 'top' : 'bottom') : dv < 0 ? 'right' : 'left'
    closed.set(other, marks.add(`${side} ${across === null ? Math.min(piece.from.u, piece.to.u) : Math.min(piece.from.v, piece.to.v)}`))
  }

  const [longU, longV] = [
    Math.abs(nth(us.values, 1) - nth(us.values, 0)) * nth(sheet.scale, 0),
    Math.abs(nth(vs.values, 1) - nth(vs.values, 0)) * nth(sheet.scale, 1)
  ]
  const inside = blanks()
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const key = row * columns + column
      const pieces = cells.get(key)
      const within = inside(column, row)
      if (!pieces && !within) continue
      meshCell(column, row, pieces ?? [], closed.get(key) ?? new Set())
    }
  }

  /** Whether the bottom of a cell without any edge on its rim is part of the face. */
  function blanks(): (column: number, row: number) => boolean {
    const share = 0.4871
    interface Hit {
      at: number
      /** The face is on the side of larger numbers. */
      above: boolean
    }
    const inColumn = new Map<number, Hit[]>()
    const inRow = new Map<number, Hit[]>()
    const put = (lists: Map<number, Hit[]>, key: number, hit: Hit): void => {
      const there = lists.get(key)
      if (there) there.push(hit)
      else lists.set(key, [hit])
    }
    for (const [key, pieces] of cells) {
      const [column, row] = [key % columns, Math.floor(key / columns)]
      for (const { from, to } of pieces) {
        if (from.u > share !== to.u > share) put(inColumn, column, { at: row + from.v + ((share - from.u) / (to.u - from.u)) * (to.v - from.v), above: to.u > from.u })
        if (from.v > share !== to.v > share) put(inRow, row, { at: column + from.u + ((share - from.v) / (to.v - from.v)) * (to.u - from.u), above: to.v < from.v })
      }
    }
    for (const lists of [inColumn, inRow]) for (const hits of lists.values()) hits.sort((a, b) => a.at - b.at)
    const look = (hits: Hit[] | undefined, at: number, period: number | null): boolean | null => {
      if (!hits || hits.length === 0) return null
      const next = hits.find((hit) => hit.at > at) ?? (period !== null ? hits[0] : undefined)
      if (next) return !next.above
      return nth(hits, hits.length - 1).above
    }
    const known = new Map<number, boolean>()
    const waiting: number[] = []
    if (ways.length === 0) return () => true
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const answer = look(inColumn.get(column), row, vs.period) ?? look(inRow.get(row), column, us.period)
        const key = row * columns + column
        if (answer === null) waiting.push(key)
        else known.set(key, answer)
      }
    }
    // Far from every edge, a cell is what the one beside it is.
    for (let open = waiting; open.length > 0;) {
      const rest = open.filter((key) => {
        const [column, row] = [key % columns, Math.floor(key / columns)]
        for (const [c, r] of [[column + 1, row], [column - 1, row], [column, row + 1], [column, row - 1]] as const) {
          const [cc, rr] = [us.period !== null ? (c + columns) % columns : c, vs.period !== null ? (r + rows) % rows : r]
          if (cc < 0 || cc >= columns || rr < 0 || rr >= rows) continue
          const other = rr * columns + cc
          const answer = known.get(other)
          if (answer === undefined || cells.has(other)) continue
          known.set(key, answer)
          return false
        }
        return true
      })
      if (rest.length === open.length) break
      open = rest
    }
    return (column, row) => known.get(row * columns + column) ?? false
  }

  function meshCell(column: number, row: number, pieces: Piece[], outside: ReadonlySet<string>): void {
    const spots: (Spot & { p: Vec })[] = []
    const numbers = new Map<string | Vec, number>()
    // Places from edges are known by themselves, because the last digits of where they are differ. A tip is in many places.
    const numberOf = (spot: Spot & { p: Vec }): number => {
      const key = isTip(row + spot.v) ? `${spot.u.toFixed(9)},${spot.v}` : spot.p
      const known = numbers.get(key)
      if (known !== undefined) return known
      numbers.set(key, spots.length)
      return spots.push(spot) - 1
    }
    const sides: [number, number][] = pieces.map(({ from, to }) => [numberOf(from), numberOf(to)])
    const [nextColumn, nextRow] = [us.period !== null ? (column + 1) % columns : column + 1, vs.period !== null ? (row + 1) % rows : row + 1]

    // Once around the rim, with every place that some edge has on it.
    const rim: { spot: Spot & { p: Vec }; side: string; share: number }[] = []
    const along = (side: string, lines: Map<number, Vec> | undefined, cell: number, many: number, period: number | null, spot: (share: number, p: Vec | null) => Spot & { p: Vec }, down: boolean): void => {
      const between = [...(lines ?? [])].map(([count, p]) => ({ share: local(count, cell, many, period), p })).filter(({ share }) => share > 0 && share < 1)
      const corner = down ? 1 : 0
      const entries = [{ share: corner, p: null as Vec | null }, ...between.sort((a, b) => (down ? b.share - a.share : a.share - b.share))]
      for (const { share, p } of entries) rim.push({ spot: spot(share, p), side, share })
    }
    const cornerAt = (u: number, v: number): Vec => {
      const [c, r] = [u ? nextColumn : column, v ? nextRow : row]
      return onU.get(c)?.get(r) ?? (isTip(row + v) ? at(0, row + v) : at(column + u, row + v))
    }
    along('bottom', onV.get(row), column, columns, us.period, (share, p) => ({ u: share, v: 0, p: p ?? cornerAt(share, 0) }), false)
    along('right', onU.get(nextColumn), row, rows, vs.period, (share, p) => ({ u: 1, v: share, p: p ?? cornerAt(1, share) }), false)
    along('top', onV.get(nextRow), column, columns, us.period, (share, p) => ({ u: share, v: 1, p: p ?? cornerAt(share, 1) }), true)
    along('left', onU.get(column), row, rows, vs.period, (share, p) => ({ u: 0, v: share, p: p ?? cornerAt(0, share) }), true)

    const covered = new Set(sides.map(([a, b]) => `${a} ${b}`))
    const [ends, starts] = [new Set(sides.map(([, b]) => b)), new Set(sides.map(([a]) => a))]
    const ids = rim.map(({ spot }) => numberOf(spot))
    const count = rim.length
    const state: (boolean | null)[] = rim.map(({ side, share }, i) => {
      const next = nth(rim, (i + 1) % count)
      if (covered.has(`${nth(ids, i)} ${nth(ids, (i + 1) % count)}`)) return true
      const until = next.side === side ? next.share : side === 'bottom' || side === 'right' ? 1 : 0
      return outside.has(`${side} ${Math.min(share, until)}`) ? false : null
    })
    // Where an edge leaves the cell, the face goes on around the rim until the next one comes in.
    for (let i = 0; i < count; i++) {
      const id = nth(ids, i)
      const before = (i + count - 1) % count
      if (ends.has(id) === starts.has(id)) continue
      state[i] ??= ends.has(id)
      state[before] ??= starts.has(id)
    }
    if (!state.some((entry) => entry !== null)) state.fill(inside(column, row))
    for (let round = 0; round < 2; round++) for (let i = 0; i < count; i++) state[i] ??= state[(i + count - 1) % count] ?? null
    state.forEach((within, i) => {
      const [a, b] = [nth(ids, i), nth(ids, (i + 1) % count)]
      if (within && a !== b && !covered.has(`${a} ${b}`)) sides.push([a, b])
    })

    const flat = (id: number): Spot => ({ u: nth(spots, id).u * longU, v: nth(spots, id).v * longV })
    const loops = trace(sides, flat)
    for (const { outside: first, holes } of nested(loops.map((loop) => loop.map(flat)))) {
      const face = [first, ...holes].map((loop) => nth(loops, loop).map((id) => nth(spots, id).p))
      builder.face(sheet.surface, ...(outward ? face : face.map((ring) => ring.toReversed())))
    }
  }
}
