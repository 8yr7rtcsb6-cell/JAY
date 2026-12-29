/** Points and directions of JAY's CAD engine. Millimetres, Z up. */
export interface Vec {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** Places closer than this are the same place. A tenth of what the finest machine can do is far larger. */
export const NEAR = 1e-6

export const vec = (x: number, y: number, z: number): Vec => ({ x, y, z })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
export const times = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k, z: a.z * k })
/** `a + b * k` */
export const along = (a: Vec, b: Vec, k: number): Vec => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k })
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y + a.z * b.z
export const cross = (a: Vec, b: Vec): Vec => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
export const size = (a: Vec): number => Math.hypot(a.x, a.y, a.z)
export const gap = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
export const flipped = (a: Vec): Vec => ({ x: -a.x, y: -a.y, z: -a.z })
export const mix = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })
export function unit(a: Vec): Vec {
  const length = size(a)
  return length > 0 ? times(a, 1 / length) : a
}
/** Some direction square to this one. */
export function beside(a: Vec): Vec {
  const [x, y, z] = [Math.abs(a.x), Math.abs(a.y), Math.abs(a.z)]
  return unit(cross(a, x <= y && x <= z ? vec(1, 0, 0) : y <= z ? vec(0, 1, 0) : vec(0, 0, 1)))
}
export const list = ({ x, y, z }: Vec): [number, number, number] => [x, y, z]

/** An entry that has to be there. A missing one is a mistake in the engine, and must not become a wrong shape. */
export function nth<T>(entries: ArrayLike<T>, index: number): T {
  const entry = entries[index]
  if (entry === undefined) throw new Error('An index is out of range')
  return entry
}

/** The closest place on the way from `a` to `b`, as a share of that way. */
export function shareAlong(p: Vec, a: Vec, b: Vec): number {
  const way = sub(b, a)
  const length = dot(way, way)
  return length > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), way) / length)) : 0
}
export const gapToLine = (p: Vec, a: Vec, b: Vec): number => gap(p, mix(a, b, shareAlong(p, a, b)))

export interface Box {
  low: Vec
  high: Vec
}
export function boxAround(points: Iterable<Vec>): Box {
  let [ax, ay, az, bx, by, bz] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const { x, y, z } of points) {
    if (x < ax) ax = x
    if (y < ay) ay = y
    if (z < az) az = z
    if (x > bx) bx = x
    if (y > by) by = y
    if (z > bz) bz = z
  }
  return { low: vec(ax, ay, az), high: vec(bx, by, bz) }
}
export const touching = (a: Box, b: Box, room = NEAR): boolean =>
  a.low.x <= b.high.x + room && b.low.x <= a.high.x + room &&
  a.low.y <= b.high.y + room && b.low.y <= a.high.y + room &&
  a.low.z <= b.high.z + room && b.low.z <= a.high.z + room

/** Moves without changing sizes: three rows of a rotation (or a mirror image) and a shift. */
export interface Move {
  readonly rows: readonly [Vec, Vec, Vec]
  readonly shift: Vec
}
export const STILL: Move = { rows: [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)], shift: vec(0, 0, 0) }
export const turn = ({ rows }: Move, a: Vec): Vec => ({ x: dot(rows[0], a), y: dot(rows[1], a), z: dot(rows[2], a) })
export const place = (move: Move, a: Vec): Vec => add(turn(move, a), move.shift)
const columns = ([a, b, c]: Move['rows']): [Vec, Vec, Vec] => [vec(a.x, b.x, c.x), vec(a.y, b.y, c.y), vec(a.z, b.z, c.z)]
/** First `b`, then `a`. */
export function after(a: Move, b: Move): Move {
  const [x, y, z] = columns(b.rows)
  const row = (r: Vec): Vec => vec(dot(r, x), dot(r, y), dot(r, z))
  return { rows: [row(a.rows[0]), row(a.rows[1]), row(a.rows[2])], shift: place(a, b.shift) }
}
export function back(move: Move): Move {
  const rows = columns(move.rows)
  return { rows, shift: flipped(turn({ rows, shift: vec(0, 0, 0) }, move.shift)) }
}
export const isMirror = ({ rows: [a, b, c] }: Move): boolean => dot(cross(a, b), c) < 0
/** Around the fixed X axis first, then Y, then Z, in degrees. */
export function moveOf(position: readonly number[], rotation: readonly number[]): Move {
  // Quarter turns come out exact, so that turned parts still meet in one plane.
  const [[sx, cx], [sy, cy], [sz, cz]] = [0, 1, 2].map((axis) => {
    const angle = (((rotation[axis] ?? 0) % 360) + 360) % 360
    if (angle % 90 === 0) return [[0, 1], [1, 0], [0, -1], [-1, 0]][angle / 90] ?? [0, 1]
    return [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)]
  }) as [[number, number], [number, number], [number, number]]
  return {
    rows: [
      vec(cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz),
      vec(cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz),
      vec(-sy, sx * cy, cx * cy)
    ],
    shift: vec(position[0] ?? 0, position[1] ?? 0, position[2] ?? 0)
  }
}
/** The other way round: degrees around X, then Y, then Z. */
export function anglesOf({ rows: [a, b, c] }: Move): [number, number, number] {
  const degrees = (angle: number): number => (angle * 180) / Math.PI + 0
  // Looking straight along Y, X and Z turn the same way, so one of them is enough.
  if (Math.abs(c.x) > 1 - 1e-12) return [degrees(Math.atan2(-b.z, b.y)), c.x < 0 ? 90 : -90, 0]
  return [degrees(Math.atan2(c.y, c.z)), degrees(Math.asin(-c.x)), degrees(Math.atan2(b.x, a.x))]
}
