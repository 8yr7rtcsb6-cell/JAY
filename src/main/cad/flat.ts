import { NEAR, nth, type Vec } from './vec'

/** Flat geometry: outlines, what is inside them, and how to fill them with triangles. */

export interface Spot {
  readonly u: number
  readonly v: number
}
/** Looks at a plane along its steepest axis. That keeps every coordinate exact, and what runs anticlockwise stays so. */
export function viewOf(normal: Vec): (p: Vec) => Spot {
  const [x, y, z] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)]
  if (z >= x && z >= y) return normal.z > 0 ? (p) => ({ u: p.x, v: p.y }) : (p) => ({ u: p.y, v: p.x })
  if (x >= y) return normal.x > 0 ? (p) => ({ u: p.y, v: p.z }) : (p) => ({ u: p.z, v: p.y })
  return normal.y > 0 ? (p) => ({ u: p.z, v: p.x }) : (p) => ({ u: p.x, v: p.z })
}
export const twice = (a: Spot, b: Spot, c: Spot): number => (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u)
/** Positive when it runs anticlockwise. */
export function areaOf(loop: readonly Spot[]): number {
  const first = nth(loop, 0)
  let sum = 0
  for (let i = 1; i + 1 < loop.length; i++) sum += twice(first, nth(loop, i), nth(loop, i + 1))
  return sum / 2
}

export interface Side {
  a: Spot
  b: Spot
  loop: number
  index: number
}
/** Answers questions about an outline with holes, and looks only at the few sides that matter. */
export class Region {
  private readonly rows: Side[][] = []
  private low = Infinity
  private high = -Infinity
  private step = 1

  constructor(private readonly loops: readonly (readonly Spot[])[]) {
    let count = 0
    for (const loop of loops) {
      count += loop.length
      for (const { v } of loop) {
        if (v < this.low) this.low = v
        if (v > this.high) this.high = v
      }
    }
    const rows = Math.max(1, Math.min(4096, Math.ceil(count / 4)))
    this.step = Math.max((this.high - this.low) / rows, NEAR)
    for (let i = 0; i < rows; i++) this.rows.push([])
    loops.forEach((loop, at) =>
      loop.forEach((a, index) => {
        const side = { a, b: nth(loop, (index + 1) % loop.length), loop: at, index }
        const [from, to] = this.span(Math.min(side.a.v, side.b.v) - NEAR, Math.max(side.a.v, side.b.v) + NEAR)
        for (let i = from; i <= to; i++) this.rows[i]?.push(side)
      })
    )
  }

  private span(from: number, to: number): [number, number] {
    const row = (v: number): number => Math.min(this.rows.length - 1, Math.max(0, Math.floor((v - this.low) / this.step)))
    return [row(from), row(to)]
  }

  /** Sides that come near a stretch of `v`. */
  *between(from: number, to: number): Generator<Side> {
    if (to < this.low - NEAR || from > this.high + NEAR) return
    const [first, last] = this.span(from, to)
    for (let i = first; i <= last; i++) {
      for (const side of nth(this.rows, i)) {
        // A long side is in many rows, but counts once: in the first one looked at.
        if (i === first || this.span(Math.min(side.a.v, side.b.v) - NEAR, 0)[0] === i) yield side
      }
    }
  }

  /** The sides a place lies on. */
  sidesAt(p: Spot, room = NEAR): Side[] {
    return [...this.between(p.v - room, p.v + room)].filter(({ a, b }) => gapToSide(p, a, b) <= room)
  }

  where(p: Spot, room = NEAR): 'in' | 'out' | 'edge' {
    if (p.v < this.low - room || p.v > this.high + room) return 'out'
    let inside = false
    for (const { a, b } of this.between(p.v, p.v)) {
      if (gapToSide(p, a, b) <= room) return 'edge'
      if (a.v > p.v !== b.v > p.v && p.u < ((b.u - a.u) * (p.v - a.v)) / (b.v - a.v) + a.u) inside = !inside
    }
    return inside ? 'in' : 'out'
  }

  /** A place well inside, away from the sides. */
  middle(): Spot {
    const levels = [...new Set(this.loops.flat().map(({ v }) => v))].sort((a, b) => a - b)
    const gaps = levels.slice(1).map((v, i) => ({ v: (v + nth(levels, i)) / 2, room: v - nth(levels, i) }))
    gaps.sort((a, b) => b.room - a.room)
    let best = { u: 0, v: 0 }
    let most = -1
    for (const { v, room } of gaps.slice(0, 4)) {
      const cuts: number[] = []
      for (const { a, b } of this.between(v, v)) if (a.v > v !== b.v > v) cuts.push(((b.u - a.u) * (v - a.v)) / (b.v - a.v) + a.u)
      cuts.sort((a, b) => a - b)
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const width = nth(cuts, i + 1) - nth(cuts, i)
        if (Math.min(width, room) > most) {
          most = Math.min(width, room)
          best = { u: nth(cuts, i) + width / 2, v }
        }
      }
    }
    return best
  }
}

export function gapToSide(p: Spot, a: Spot, b: Spot): number {
  const [u, v] = [b.u - a.u, b.v - a.v]
  const length = u * u + v * v
  const t = length > 0 ? Math.min(1, Math.max(0, ((p.u - a.u) * u + (p.v - a.v) * v) / length)) : 0
  return Math.hypot(p.u - a.u - u * t, p.v - a.v - v * t)
}

/** Which loops are outsides and which are holes in them. Outsides run anticlockwise. */
export function nested(loops: readonly (readonly Spot[])[]): { outside: number; holes: number[] }[] {
  const areas = loops.map(areaOf)
  const cells = areas.flatMap((area, outside) => (area > 0 ? [{ outside, holes: [] as number[] }] : []))
  const holes = areas.flatMap((area, index) => (area < 0 ? [index] : []))
  const [only] = cells
  if (cells.length === 1 && only) {
    // Holes can't be larger than what they are in. One that is comes from the way around the outside.
    only.holes.push(...holes.filter((hole) => -nth(areas, hole) < nth(areas, only.outside)))
    return cells
  }
  if (holes.length === 0) return cells
  const regions = new Map<number, Region>()
  for (const hole of holes) {
    const loop = nth(loops, hole)
    const around = cells
      .filter(({ outside }) => nth(areas, outside) > -nth(areas, hole))
      .sort((a, b) => nth(areas, a.outside) - nth(areas, b.outside))
      .find(({ outside }) => {
        const region = regions.get(outside) ?? new Region([nth(loops, outside)])
        regions.set(outside, region)
        // Corners may touch the outside, so the first one that doesn't decides.
        const [answer] = loop.map((p) => region.where(p)).filter((where) => where !== 'edge')
        return answer === 'in'
      })
    around?.holes.push(hole)
  }
  return cells
}

/**
 * Fills an outline and its holes with triangles, by cutting off one corner after the other. The numbers in the
 * answer count through all loops in their order.
 */
export function triangles(loops: readonly (readonly Spot[])[]): [number, number, number][] {
  const spots = loops.flat()
  if (spots.length === 3) return [[0, 1, 2]]
  if (loops.length === 1 && spots.length === 4) {
    const [a, b, c, d] = [nth(spots, 0), nth(spots, 1), nth(spots, 2), nth(spots, 3)]
    if (twice(a, b, c) > 0 && twice(a, c, d) > 0) return [[0, 1, 2], [0, 2, 3]]
    if (twice(b, c, d) > 0 && twice(b, d, a) > 0) return [[1, 2, 3], [1, 3, 0]]
  }
  let start = 0
  const rings = loops.map((loop) => loop.map(() => start++))
  const joined = withoutHoles(spots, rings)
  return clip(spots, joined)
}

/** Connects each hole with the outside by a cut, so that one long loop remains. */
function withoutHoles(spots: readonly Spot[], [outside, ...holes]: number[][]): number[] {
  const ring = [...(outside ?? [])]
  const rightmost = (hole: number[]): number => hole.reduce((best, at) => (nth(spots, at).u > nth(spots, best).u ? at : best))
  const waiting = holes.map((hole) => ({ hole, at: rightmost(hole) })).sort((a, b) => nth(spots, b.at).u - nth(spots, a.at).u)
  for (const { hole, at } of waiting) {
    const p = nth(spots, at)
    // The closest side straight to the right of the hole, and then the corner of it that can be seen.
    let [best, bestU] = [-1, Infinity]
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [nth(spots, nth(ring, i)), nth(spots, nth(ring, (i + 1) % ring.length))]
      if (a.v > p.v || b.v < p.v || a.v === b.v) continue
      const u = a.u + ((p.v - a.v) / (b.v - a.v)) * (b.u - a.u)
      if (u >= p.u - NEAR && u < bestU) [best, bestU] = [i, u]
    }
    if (best < 0) continue
    const next = (best + 1) % ring.length
    let bridge = nth(spots, nth(ring, best)).u > nth(spots, nth(ring, next)).u ? best : next
    if (nth(spots, nth(ring, best)).v === p.v) bridge = best
    else if (nth(spots, nth(ring, next)).v === p.v) bridge = next
    const hit = { u: bestU, v: p.v }
    const corner = nth(spots, nth(ring, bridge))
    let flattest = Infinity
    const turned = twice(p, hit, corner) < 0
    for (let i = 0; i < ring.length; i++) {
      const q = nth(spots, nth(ring, i))
      if (q.u < p.u || q === corner) continue
      const [a, b, c] = turned ? [p, corner, hit] : [p, hit, corner]
      if (twice(a, b, q) < 0 || twice(b, c, q) < 0 || twice(c, a, q) < 0) continue
      const before = nth(spots, nth(ring, (i + ring.length - 1) % ring.length))
      const behind = nth(spots, nth(ring, (i + 1) % ring.length))
      if (!inCorner(before, q, behind, p)) continue
      const steep = Math.abs(q.v - p.v) / Math.max(q.u - p.u, 1e-300)
      if (steep < flattest) [flattest, bridge] = [steep, i]
    }
    // Cuts can end at one corner more than once. Only the copy that looks at the hole will do.
    const target = nth(spots, nth(ring, bridge))
    for (let i = 0; i < ring.length; i++) {
      const q = nth(spots, nth(ring, i))
      if (q.u !== target.u || q.v !== target.v) continue
      if (inCorner(nth(spots, nth(ring, (i + ring.length - 1) % ring.length)), q, nth(spots, nth(ring, (i + 1) % ring.length)), p)) bridge = i
    }
    const from = hole.indexOf(at)
    ring.splice(bridge + 1, 0, ...hole.slice(from), ...hole.slice(0, from), at, nth(ring, bridge))
  }
  return ring
}
/** Whether `p` is seen from the corner `b` on the inside of the way from `a` to `c`. */
function inCorner(a: Spot, b: Spot, c: Spot, p: Spot): boolean {
  return twice(a, b, c) > 0 ? twice(a, b, p) >= 0 && twice(b, c, p) >= 0 : twice(a, b, p) >= 0 || twice(b, c, p) >= 0
}

function clip(spots: readonly Spot[], ring: number[]): [number, number, number][] {
  const count = ring.length
  const found: [number, number, number][] = []
  const at = (i: number): Spot => nth(spots, nth(ring, i))
  const next = ring.map((_, i) => (i + 1) % count)
  const before = ring.map((_, i) => (i + count - 1) % count)
  // Only corners that point inwards can be in the way of a cut, so those are kept in a grid.
  const [us, vs] = [ring.map((_, i) => at(i).u), ring.map((_, i) => at(i).v)]
  const [lowU, lowV] = [us.reduce((a, b) => Math.min(a, b), Infinity), vs.reduce((a, b) => Math.min(a, b), Infinity)]
  const wide = Math.max(us.reduce((a, b) => Math.max(a, b), -Infinity) - lowU, vs.reduce((a, b) => Math.max(a, b), -Infinity) - lowV, 1e-9)
  const cells = Math.max(1, Math.min(128, Math.ceil(Math.sqrt(count / 2))))
  const cell = (value: number, low: number): number => Math.min(cells - 1, Math.max(0, Math.floor(((value - low) / wide) * cells)))
  const grid: Set<number>[] = Array.from({ length: cells * cells }, () => new Set())
  const homeOf = (i: number): Set<number> => nth(grid, cell(at(i).v, lowV) * cells + cell(at(i).u, lowU))
  const turnAt = (i: number): number => twice(at(nth(before, i)), at(i), at(nth(next, i)))
  for (let i = 0; i < count; i++) if (turnAt(i) <= 0) homeOf(i).add(i)

  const isEar = (i: number): boolean => {
    const [p, n] = [nth(before, i), nth(next, i)]
    const [a, b, c] = [at(p), at(i), at(n)]
    if (twice(a, b, c) <= 0) return false
    const [fromU, toU] = [cell(Math.min(a.u, b.u, c.u), lowU), cell(Math.max(a.u, b.u, c.u), lowU)]
    const [fromV, toV] = [cell(Math.min(a.v, b.v, c.v), lowV), cell(Math.max(a.v, b.v, c.v), lowV)]
    for (let v = fromV; v <= toV; v++) {
      for (let u = fromU; u <= toU; u++) {
        for (const k of nth(grid, v * cells + u)) {
          if (k === p || k === n) continue
          const q = at(k)
          if ((q.u === a.u && q.v === a.v) || (q.u === b.u && q.v === b.v) || (q.u === c.u && q.v === c.v)) continue
          if (twice(a, b, q) >= 0 && twice(b, c, q) >= 0 && twice(c, a, q) >= 0) return false
        }
      }
    }
    return true
  }
  let left = count
  const gone = new Uint8Array(count)
  // Most corners of a plate with holes can never be cut off, so only those that can are looked at.
  let [waiting, later]: [number[], number[]] = [ring.map((_, i) => i).filter((i) => turnAt(i) > 0), []]
  let blocked = 0
  while (left > 3) {
    if (waiting.length === 0) {
      // After a whole round without a corner to cut, what is left is as thin as a line. Any order will do.
      if (later.length <= blocked) {
        const rest = next.findIndex((_, i) => gone[i] === 0)
        cut(later.find((i) => gone[i] === 0) ?? rest)
        continue
      }
      ;[waiting, later, blocked] = [later.reverse(), [], 0]
    }
    const i = waiting.pop()
    if (i === undefined || gone[i] || turnAt(i) <= 0) continue
    if (isEar(i)) cut(i)
    else {
      later.push(i)
      blocked++
    }
  }
  const last = next.findIndex((_, i) => gone[i] === 0)
  found.push([nth(ring, nth(before, last)), nth(ring, last), nth(ring, nth(next, last))])
  return found

  function cut(i: number): void {
    const [p, n] = [nth(before, i), nth(next, i)]
    if (turnAt(i) !== 0) found.push([nth(ring, p), nth(ring, i), nth(ring, n)])
    homeOf(i).delete(i)
    gone[i] = 1
    next[p] = n
    before[n] = p
    left--
    blocked = 0
    for (const k of [p, n]) {
      if (turnAt(k) <= 0) continue
      homeOf(k).delete(k)
      later.push(k)
    }
  }
}
