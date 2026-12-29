import { areaOf, nested, triangles, viewOf, type Spot } from './flat'
import { movedSurface, sameSurface, type Surface } from './surface'
import { boxAround, dot, gap, gapToLine, isMirror, NEAR, nth, place, turn, type Box, type Move, type Vec } from './vec'

/** A step that can't be done. JAY has a sentence for each code. */
export class Refused extends Error {
  constructor(
    readonly code: string,
    readonly where: { part?: string; step?: number } = {}
  ) {
    super(code)
  }
}

/** One flat piece of a body's skin. Its loops name corners: the outside runs anticlockwise seen from outside, holes clockwise. */
export interface Facet {
  readonly surface: Surface
  readonly normal: Vec
  /** `dot(normal, p)` for every place in its plane. */
  readonly level: number
  readonly loops: readonly (readonly number[])[]
}
/** A closed body. Facets that meet share their corners. */
export interface Solid {
  readonly points: readonly Vec[]
  readonly facets: readonly Facet[]
}
export const EMPTY: Solid = { points: [], facets: [] }

/** Gives places numbers, and the same number to places that are the same. */
export class Pool {
  readonly points: Vec[] = []
  private readonly cells = new Map<number, number[]>()

  add(p: Vec): number {
    const cell = 8 * NEAR
    const [x, y, z] = [p.x / cell, p.y / cell, p.z / cell]
    const [fx, fy, fz] = [Math.floor(x), Math.floor(y), Math.floor(z)]
    const room = 0.125
    let own = 0
    for (let i = x - fx < room ? -1 : 0; i <= (x - fx > 1 - room ? 1 : 0); i++) {
      for (let j = y - fy < room ? -1 : 0; j <= (y - fy > 1 - room ? 1 : 0); j++) {
        for (let k = z - fz < room ? -1 : 0; k <= (z - fz > 1 - room ? 1 : 0); k++) {
          const key = Math.imul(fx + i, 73856093) ^ Math.imul(fy + j, 19349663) ^ Math.imul(fz + k, 83492791)
          if (i === 0 && j === 0 && k === 0) own = key
          for (const id of this.cells.get(key) ?? []) if (gap(nth(this.points, id), p) <= NEAR) return id
        }
      }
    }
    const id = this.points.push(p) - 1
    const there = this.cells.get(own)
    if (there) there.push(id)
    else this.cells.set(own, [id])
    return id
  }
  at = (id: number): Vec => nth(this.points, id)
}

export const CORNERS = 2 ** 26
export const edgeKey = (a: number, b: number): number => (a < b ? a * CORNERS + b : b * CORNERS + a)
export const wayKey = (a: number, b: number): number => a * CORNERS + b

/** Drops corners that became one. Null when no area is left. */
export function tidyLoop(loop: readonly number[]): number[] | null {
  const kept = loop.filter((id, i) => id !== loop[(i + 1) % loop.length])
  return kept.length >= 3 ? kept : null
}

/** The plane of a loop. Works for any outline, and takes the average where it isn't quite flat. */
export function planeOf(points: readonly Vec[]): { normal: Vec; level: number } | null {
  let [x, y, z] = [0, 0, 0]
  const o = nth(points, 0)
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [nth(points, i), nth(points, (i + 1) % points.length)]
    x += (a.y - b.y) * (a.z + b.z - 2 * o.z)
    y += (a.z - b.z) * (a.x + b.x - 2 * o.x)
    z += (a.x - b.x) * (a.y + b.y - 2 * o.y)
  }
  const length = Math.hypot(x, y, z)
  if (length < 1e-12) return null
  // Without this, a plane along the axes would be off by the last digit, and so would everything cut with it.
  const clean = (value: number): number => (Math.abs(value) < 1e-13 ? 0 : Math.abs(Math.abs(value) - 1) < 1e-13 ? Math.sign(value) : value)
  const normal = { x: clean(x / length), y: clean(y / length), z: clean(z / length) }
  return { normal, level: points.reduce((sum, p) => sum + dot(normal, p), 0) / points.length }
}

/** Collects flat outlines and makes a body of them. */
export class Builder {
  readonly pool = new Pool()
  private readonly facets: Facet[] = []

  face(surface: Surface, ...loops: Vec[][]): void {
    const kept = loops.map((loop) => tidyLoop(loop.map((p) => this.pool.add(p)))).filter((loop) => loop !== null)
    const [outside] = kept
    if (!outside) return
    const plane = planeOf(outside.map(this.pool.at))
    if (!plane) return
    const facet = { surface, ...plane, loops: kept }
    // A piece that is bent by a millionth already spoils exact cuts. Triangles are always flat.
    if (kept.every((loop) => loop.every((id) => Math.abs(dot(plane.normal, this.pool.at(id)) - plane.level) < NEAR / 100))) this.facets.push(facet)
    else {
      for (const corners of trianglesOf({ points: this.pool.points, facets: [] }, facet)) {
        const own = planeOf(corners.map(this.pool.at))
        if (own) this.facets.push({ surface, ...own, loops: [corners] })
      }
    }
  }
  build = (): Solid => settle({ points: this.pool.points, facets: this.facets })
}

export function moved(solid: Solid, move: Move): Solid {
  const surfaces = new Map<Surface, Surface>()
  const surfaceOf = (surface: Surface): Surface => {
    const known = surfaces.get(surface) ?? movedSurface(surface, move)
    surfaces.set(surface, known)
    return known
  }
  const mirror = isMirror(move)
  return {
    points: solid.points.map((p) => place(move, p)),
    facets: solid.facets.map(({ surface, normal, level, loops }) => {
      const turned = turn(move, normal)
      return {
        surface: surfaceOf(surface),
        normal: turned,
        level: level + dot(turned, move.shift),
        loops: mirror ? loops.map((loop) => loop.toReversed()) : loops
      }
    })
  }
}

export const cornersOf = (solid: Solid, { loops }: Facet): Vec[] => loops.flatMap((loop) => loop.map((id) => nth(solid.points, id)))
export const boxOf = (solid: Solid): Box => boxAround(solid.points)

/** The triangles of a facet, as corner numbers of the body. */
export function trianglesOf({ points }: Solid, { loops, normal }: Facet): [number, number, number][] {
  const view = viewOf(normal)
  const ids = loops.flat()
  return triangles(loops.map((loop) => loop.map((id) => view(nth(points, id))))).map(([a, b, c]) => [nth(ids, a), nth(ids, b), nth(ids, c)])
}

/** Every side has to be shared by facets that run along it in opposite directions, or the body has a gap. */
export function isClosed({ facets }: Solid): boolean {
  const open = new Map<number, number>()
  for (const { loops } of facets) {
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i++) {
        const [a, b] = [nth(loop, i), nth(loop, (i + 1) % loop.length)]
        const key = edgeKey(a, b)
        const sum = (open.get(key) ?? 0) + (a < b ? 1 : -1)
        if (sum === 0) open.delete(key)
        else open.set(key, sum)
      }
    }
  }
  return open.size === 0
}

/** Follows sides that each have their area on the left, always turning so that the smallest areas come out. */
export function trace(ways: Iterable<readonly [number, number]>, spotOf: (id: number) => Spot): number[][] {
  const leaving = new Map<number, { to: number; angle: number; used: boolean }[]>()
  for (const [from, to] of ways) {
    const [a, b] = [spotOf(from), spotOf(to)]
    const entry = { to, angle: Math.atan2(b.v - a.v, b.u - a.u), used: false }
    const there = leaving.get(from)
    if (there) there.push(entry)
    else leaving.set(from, [entry])
  }
  const loops: number[][] = []
  for (const [start, first] of leaving) {
    for (const begin of first) {
      if (begin.used) continue
      begin.used = true
      const loop = [start]
      let [from, at] = [start, begin.to]
      // A way that leads nowhere means the outline is broken. It is left out, and the check for gaps finds it.
      while (at !== start || loop.length < 2 || !closes(from, at, begin.to)) {
        const [here, last] = [spotOf(at), spotOf(from)]
        const backwards = Math.atan2(last.v - here.v, last.u - here.u)
        let best: { to: number; angle: number; used: boolean } | null = null
        let least = Infinity
        for (const way of leaving.get(at) ?? []) {
          if (way.used) continue
          let turned = backwards - way.angle
          while (turned <= 1e-12) turned += 2 * Math.PI
          if (turned < least) [best, least] = [way, turned]
        }
        if (!best) {
          loop.length = 0
          break
        }
        loop.push(at)
        best.used = true
        ;[from, at] = [at, best.to]
      }
      if (loop.length >= 3) loops.push(loop)
    }
  }
  return loops

  /** Back at the start, the way on has to be the one it began with. Otherwise two areas only share a corner. */
  function closes(from: number, start: number, second: number): boolean {
    const [here, last, next] = [spotOf(start), spotOf(from), spotOf(second)]
    const backwards = Math.atan2(last.v - here.v, last.u - here.u)
    const turnTo = (angle: number): number => {
      let turned = backwards - angle
      while (turned <= 1e-12) turned += 2 * Math.PI
      return turned
    }
    const own = turnTo(Math.atan2(next.v - here.v, next.u - here.u))
    return !(leaving.get(start) ?? []).some((way) => !way.used && turnTo(way.angle) < own)
  }
}

/** Joins facets that lie in one plane and belong to one surface, takes out needless corners and renumbers the rest. */
export function settle(solid: Solid): Solid {
  const { points } = solid
  const surfaces: Surface[] = []
  const known = new Map<Surface, Surface>()
  const surfaceOf = (surface: Surface): Surface => {
    if (surface.kind === 'plane' || surface.kind === 'other') return surface
    const before = known.get(surface)
    if (before) return before
    const same = surfaces.find((entry) => sameSurface(entry, surface)) ?? surface
    if (same === surface) surfaces.push(surface)
    known.set(surface, same)
    return same
  }

  interface Group {
    surface: Surface
    normal: Vec
    level: number
    facets: Facet[]
  }
  const byLevel = new Map<number, Group[]>()
  const groups: Group[] = []
  for (const entry of solid.facets) {
    const facet = { ...entry, surface: surfaceOf(entry.surface) }
    const row = Math.round(facet.level * 100)
    const group = [row - 1, row, row + 1]
      .flatMap((at) => byLevel.get(at) ?? [])
      .find(
        ({ surface, normal, level }) =>
          (surface === facet.surface || (surface.kind === 'plane' && facet.surface.kind === 'plane')) &&
          Math.abs(level - facet.level) < NEAR && dot(normal, facet.normal) > 1 - 1e-13
      )
    if (group) group.facets.push(facet)
    else {
      const made = { surface: facet.surface, normal: facet.normal, level: facet.level, facets: [facet] }
      groups.push(made)
      byLevel.set(row, [...(byLevel.get(row) ?? []), made])
    }
  }

  const joined: Facet[] = []
  for (const { facets, surface, normal, level } of groups) {
    if (facets.length === 1) {
      joined.push(...facets)
      continue
    }
    const ways = new Map<number, [number, number]>()
    let shared = false
    for (const { loops } of facets) {
      for (const loop of loops) {
        loop.forEach((a, i) => {
          const b = nth(loop, (i + 1) % loop.length)
          if (ways.delete(wayKey(b, a))) shared = true
          else ways.set(wayKey(a, b), [a, b])
        })
      }
    }
    if (!shared) {
      joined.push(...facets)
      continue
    }
    const view = viewOf(normal)
    const loops = trace(ways.values(), (id) => view(nth(points, id)))
    const spots = loops.map((loop) => loop.map((id) => view(nth(points, id))))
    for (const { outside, holes } of nested(spots)) joined.push({ surface, normal, level, loops: [nth(loops, outside), ...holes.map((hole) => nth(loops, hole))] })
  }

  // A corner between two sides that go straight on isn't one. It has to go everywhere at once.
  const beside = new Map<number, Set<number>>()
  for (const { loops } of joined) {
    for (const loop of loops) {
      loop.forEach((id, i) => {
        const there = beside.get(id) ?? new Set()
        beside.set(id, there.add(nth(loop, (i + 1) % loop.length)).add(nth(loop, (i + loop.length - 1) % loop.length)))
      })
    }
  }
  const needless = new Set<number>()
  for (const [id, others] of beside) {
    if (others.size !== 2) continue
    const [a, b] = [...others] as [number, number]
    // Neighbours that both go would leave the next check with a side that isn't there any more.
    if (gapToLine(nth(points, id), nth(points, a), nth(points, b)) < NEAR / 10) needless.add(id)
  }
  const numbers = new Map<number, number>()
  const kept: Vec[] = []
  const numberOf = (id: number): number => {
    const before = numbers.get(id)
    if (before !== undefined) return before
    numbers.set(id, kept.length)
    return kept.push(nth(points, id)) - 1
  }
  const facets = joined.flatMap((facet) => {
    const loops = facet.loops.flatMap((loop) => {
      const rest = tidyLoop(loop.filter((id) => !needless.has(id)))
      return rest ? [rest.map(numberOf)] : []
    })
    return loops.length > 0 ? [{ ...facet, loops }] : []
  })
  return { points: kept, facets }
}

/** Without the true surfaces, only of the flat facets. */
export function plainVolume(solid: Solid): number {
  let sum = 0
  for (const facet of solid.facets) {
    const view = viewOf(facet.normal)
    const { x, y, z } = facet.normal
    const steep = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
    const area = facet.loops.reduce((total, loop) => total + areaOf(loop.map((id) => view(nth(solid.points, id)))), 0) / steep
    sum += (area * facet.level) / 3
  }
  return sum
}
export const turnedOut = (solid: Solid): Solid => ({
  points: solid.points,
  facets: solid.facets.map((facet) => ({ ...facet, normal: { x: -facet.normal.x, y: -facet.normal.y, z: -facet.normal.z }, level: -facet.level, loops: facet.loops.map((loop) => loop.toReversed()) }))
})
