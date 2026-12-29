import { edgeKey, type Facet, type Solid } from './solid'
import { above, circleThrough, isCurved, type Surface } from './surface'
import { add, along, dot, gap, gapToLine, mix, nth, size, sub, times, unit, vec, type Vec } from './vec'

/** The faces and edges a person sees, found again from the many small facets. */
export interface Face {
  readonly surface: Surface
  readonly facets: readonly number[]
}
export interface Edge {
  /** The faces on its two sides. */
  readonly faces: readonly [number, number]
  /** Corners of the body, in order. A closed one doesn't repeat its first. */
  readonly ids: readonly number[]
  readonly closed: boolean
  /** The facets on each side, for every piece between two corners. */
  readonly beside: readonly (readonly [number, number])[]
}
export interface Skin {
  readonly solid: Solid
  readonly faces: readonly Face[]
  readonly edges: readonly Edge[]
  readonly faceOf: readonly number[]
}

/** With `apart`, every facet of a freeform surface counts as a face of its own. */
export function skinOf(solid: Solid, apart = false): Skin {
  const { facets } = solid
  // Which facets run along each side, with the direction.
  const sides = new Map<number, { facet: number; from: number; to: number }[]>()
  facets.forEach(({ loops }, facet) => {
    for (const loop of loops) {
      loop.forEach((from, i) => {
        const to = nth(loop, (i + 1) % loop.length)
        const key = edgeKey(from, to)
        const there = sides.get(key)
        if (there) there.push({ facet, from, to })
        else sides.set(key, [{ facet, from, to }])
      })
    }
  })
  const partners = pairUp(solid, sides)

  const faceOf = new Array<number>(facets.length).fill(-1)
  const beside: number[][] = facets.map(() => [])
  for (const { left, right } of partners) {
    const [a, b] = [nth(facets, left), nth(facets, right)]
    const one = isCurved(a.surface) || (a.surface.kind === 'other' && !apart) ? a.surface === b.surface : false
    if (!one) continue
    nth(beside, left).push(right)
    nth(beside, right).push(left)
  }
  const faces: { surface: Surface; facets: number[] }[] = []
  facets.forEach(({ surface }, start) => {
    if (nth(faceOf, start) >= 0) return
    const face = { surface, facets: [] as number[] }
    const index = faces.push(face) - 1
    faceOf[start] = index
    const open = [start]
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      face.facets.push(at)
      for (const next of nth(beside, at)) {
        if (nth(faceOf, next) >= 0) continue
        faceOf[next] = index
        open.push(next)
      }
    }
  })

  // Pieces between two different faces, joined where nothing else meets them.
  const pieces = partners.filter(({ left, right }) => nth(faceOf, left) !== nth(faceOf, right))
  const at = new Map<number, number[]>()
  pieces.forEach(({ from, to }, index) => {
    for (const id of [from, to]) {
      const there = at.get(id)
      if (there) there.push(index)
      else at.set(id, [index])
    }
  })
  const pairOf = (index: number): number => {
    const { left, right } = nth(pieces, index)
    return edgeKey(nth(faceOf, left), nth(faceOf, right))
  }
  /** The piece that goes on from a corner, when the edge does. */
  const onwards = (index: number, id: number): number | null => {
    const there = at.get(id) ?? []
    if (there.length !== 2) return null
    const next = there[0] === index ? there[1] : there[0]
    return next !== undefined && next !== index && pairOf(next) === pairOf(index) ? next : null
  }
  const used = new Uint8Array(pieces.length)
  const edges: Edge[] = []
  pieces.forEach((piece, start) => {
    if (used[start]) return
    // Back to where it begins, or all the way round.
    let [first, id] = [start, piece.from]
    for (let next = onwards(first, id); next !== null && next !== start; next = onwards(first, id)) {
      const { from, to } = nth(pieces, next)
      ;[first, id] = [next, from === id ? to : from]
    }
    const closed = onwards(first, id) !== null
    const begin = nth(pieces, first)
    const faces = [nth(faceOf, begin.left), nth(faceOf, begin.right)] as [number, number]
    const ids = [id]
    const around: [number, number][] = []
    for (let index: number | null = first; index !== null && !used[index]; index = onwards(index, id)) {
      used[index] = 1
      const { from, to, left, right } = nth(pieces, index)
      around.push(nth(faceOf, left) === faces[0] ? [left, right] : [right, left])
      id = from === id ? to : from
      ids.push(id)
    }
    if (closed) ids.pop()
    edges.push({ faces, ids, closed, beside: around })
  })
  return { solid, faces, edges, faceOf }
}

interface Pair {
  from: number
  to: number
  /** The facet that runs along it from `from` to `to`, and the one that runs back. */
  left: number
  right: number
}
/** Usually two facets share a side. Where bodies touch along a line there are four, and those that enclose material belong together. */
function pairUp({ points, facets }: Solid, sides: Map<number, { facet: number; from: number; to: number }[]>): Pair[] {
  const pairs: Pair[] = []
  for (const entries of sides.values()) {
    const [first, second] = entries
    if (!first || !second) continue
    const { from, to } = first
    if (entries.length === 2) {
      pairs.push({ from, to, left: first.facet, right: second.facet })
      continue
    }
    const way = unit(sub(nth(points, to), nth(points, from)))
    const backs = entries.filter((entry) => entry.from !== from)
    for (const entry of entries.filter((one) => one.from === from)) {
      const own = nth(facets, entry.facet).normal
      const turn = (facet: number): number => {
        // Seen along the side, how far the other facet is turned away through the material.
        const other = nth(facets, facet).normal
        const angle = Math.atan2(own.x * (way.y * other.z - way.z * other.y) + own.y * (way.z * other.x - way.x * other.z) + own.z * (way.x * other.y - way.y * other.x), dot(own, other))
        return angle
      }
      backs.sort((a, b) => turn(a.facet) - turn(b.facet))
      const best = backs.shift()
      if (best) pairs.push({ from, to, left: entry.facet, right: best.facet })
    }
  }
  return pairs
}

/** A facet's true surface, with its plane for flat ones. */
export function heightOf({ surface, normal, level }: Facet, p: Vec): { distance: number; normal: Vec } {
  return above(surface, p) ?? { distance: dot(normal, p) - level, normal }
}
/** The closest place that lies on both true surfaces: on the real edge between them. */
export function ontoBoth(a: Facet, b: Facet, p: Vec): Vec {
  let at = p
  for (let i = 0; i < 6; i++) {
    const [f, g] = [heightOf(a, at), heightOf(b, at)]
    if (Math.abs(f.distance) < 1e-10 && Math.abs(g.distance) < 1e-10) break
    const lean = dot(f.normal, g.normal)
    const flat = 1 - lean * lean
    if (flat < 1e-6) {
      // Smooth into each other: there is no single line, so each pulls half of the way.
      at = along(along(at, f.normal, -f.distance / 2), g.normal, -g.distance / 2)
      continue
    }
    at = along(along(at, f.normal, -(f.distance - lean * g.distance) / flat), g.normal, -(g.distance - lean * f.distance) / flat)
  }
  // A place far away means the surfaces don't meet here, as in a damaged file.
  return gap(at, p) < 0.1 ? at : p
}

export type Line =
  | { kind: 'line'; length: number; middle: Vec; direction: Vec }
  | { kind: 'circle'; length: number; middle: Vec; radius: number; center: Vec; direction: Vec }
  | { kind: 'other'; length: number; middle: Vec }

/** What an edge really is, and places on it. */
export function lineOf({ solid, faces }: Skin, edge: Edge): { line: Line; points: Vec[] } {
  const { points, facets } = solid
  const corners = edge.ids.map((id) => nth(points, id))
  const count = edge.beside.length
  const flat = edge.faces.every((face) => !isCurved(nth(faces, face).surface))
  const places: Vec[] = []
  for (let i = 0; i < count; i++) {
    const [left, right] = nth(edge.beside, i)
    const [a, b] = [nth(corners, i), nth(corners, (i + 1) % corners.length)]
    const [f, g] = [nth(facets, left), nth(facets, right)]
    // Where a round face runs smoothly into another one, only the corners are known to be exact.
    const smooth = !flat && Math.abs(dot(heightOf(f, a).normal, heightOf(g, a).normal)) > 1 - 1e-4
    if (flat || (smooth && count > 1)) places.push(a)
    else places.push(ontoBoth(f, g, a), ontoBoth(f, g, mix(a, b, 0.5)))
    if (i === count - 1) places.push(flat || smooth ? b : ontoBoth(f, g, b))
  }
  const [first, last] = [nth(places, 0), nth(places, places.length - 1)]
  if (!edge.closed && places.every((p) => gapToLine(p, first, last) < 2e-5)) {
    return { line: { kind: 'line', length: gap(first, last), middle: mix(first, last, 0.5), direction: unit(sub(last, first)) }, points: [first, last] }
  }
  let length = 0
  for (let i = 0; i + 1 < places.length; i++) length += gap(nth(places, i), nth(places, i + 1))
  let [middle, walked] = [first, 0]
  for (let i = 0; i + 1 < places.length; i++) {
    const [a, b] = [nth(places, i), nth(places, i + 1)]
    const step = gap(a, b)
    if (walked + step >= length / 2) {
      middle = mix(a, b, step > 0 ? (length / 2 - walked) / step : 0)
      break
    }
    walked += step
  }
  const circle = circleThrough(edge.closed ? places.slice(0, -1) : places)
  if (circle) {
    const { center, axis, radius } = circle
    let angle = 0
    for (let i = 0; i + 1 < places.length; i++) angle += 2 * Math.asin(Math.min(1, gap(nth(places, i), nth(places, i + 1)) / 2 / radius))
    if (edge.closed) angle = 2 * Math.PI
    const out = sub(middle, center)
    const across = size(out) > radius / 2 ? along(center, unit(out), radius) : middle
    return { line: { kind: 'circle', length: angle * radius, middle: across, radius, center, direction: axis }, points: places }
  }
  return { line: { kind: 'other', length, middle }, points: places }
}

/** The normal of the true surface at a place on a facet, pointing out of the body. */
export function outOf(facet: Facet, p: Vec): Vec {
  const { normal } = heightOf(facet, p)
  return dot(normal, facet.normal) < 0 ? times(normal, -1) : normal
}
export const middleOfAll = (points: readonly Vec[]): Vec => times(points.reduce(add, vec(0, 0, 0)), 1 / Math.max(1, points.length))

/** The smallest step that brings a place onto several surfaces, as far as they are flat here. */
export function settleOn(p: Vec, heights: readonly { distance: number; normal: Vec }[]): Vec {
  // Independent directions one by one, each freed from those before it.
  const used: Vec[] = []
  let at = p
  for (const { distance, normal } of heights) {
    let free = normal
    for (const other of used) free = along(free, other, -dot(free, other))
    const length = Math.hypot(free.x, free.y, free.z)
    if (length < 1e-4) continue
    const way = { x: free.x / length, y: free.y / length, z: free.z / length }
    const left = distance + dot(normal, { x: at.x - p.x, y: at.y - p.y, z: at.z - p.z })
    at = along(at, way, -left / dot(normal, way))
    used.push(way)
  }
  return at
}
