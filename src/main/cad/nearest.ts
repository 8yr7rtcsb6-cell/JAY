import { heightOf, lineOf, type Skin } from './skin'
import { trianglesOf, type Facet } from './solid'
import { Tree } from './tree'
import { along, boxAround, cross, dot, gap, mix, nth, shareAlong, sub, unit, type Vec } from './vec'

/** The shortest way between two faces or edges. */

interface Thing {
  skin: Skin
  kind: 'face' | 'edge'
  index: number
}
interface Way {
  distance: number
  from: Vec
  to: Vec
}
/** One, two or three corners: a place, a line or a triangle. */
type Bit = readonly Vec[]

function bitsOf({ skin, kind, index }: Thing): Bit[] {
  const { solid, faces, edges } = skin
  if (kind === 'face') {
    return nth(faces, index).facets.flatMap((facet) =>
      trianglesOf(solid, nth(solid.facets, facet)).map((corners) => corners.map((id) => nth(solid.points, id)))
    )
  }
  const { points } = lineOf(skin, nth(edges, index))
  return points.slice(1).map((p, i) => [nth(points, i), p])
}

function ontoTriangle(p: Vec, [a, b, c]: readonly [Vec, Vec, Vec]): Vec {
  const n = cross(sub(b, a), sub(c, a))
  const inside = [[a, b], [b, c], [c, a]].every(([s, t]) => s && t && dot(cross(sub(t, s), sub(p, s)), n) >= 0)
  if (inside && dot(n, n) > 0) return along(p, n, -dot(sub(p, a), n) / dot(n, n))
  const options = [[a, b], [b, c], [c, a]].map(([s, t]) => (s && t ? mix(s, t, shareAlong(p, s, t)) : a))
  return options.reduce((best, q) => (gap(p, q) < gap(p, best) ? q : best))
}
const onto = (p: Vec, bit: Bit): Vec => {
  const [a, b, c] = bit
  if (a && b && c) return ontoTriangle(p, [a, b, c])
  return a && b ? mix(a, b, shareAlong(p, a, b)) : (a ?? p)
}
const linesOf = (bit: Bit): [Vec, Vec][] => (bit.length === 3 ? [[nth(bit, 0), nth(bit, 1)], [nth(bit, 1), nth(bit, 2)], [nth(bit, 2), nth(bit, 0)]] : bit.length === 2 ? [[nth(bit, 0), nth(bit, 1)]] : [])

function between(a: Bit, b: Bit): Way {
  let best: Way = { distance: Infinity, from: nth(a, 0), to: nth(b, 0) }
  const take = (from: Vec, to: Vec): void => {
    const distance = gap(from, to)
    if (distance < best.distance) best = { distance, from, to }
  }
  for (const p of a) take(p, onto(p, b))
  for (const p of b) take(onto(p, a), p)
  for (const [p, q] of linesOf(a)) {
    for (const [r, s] of linesOf(b)) {
      const [u, v, w] = [sub(q, p), sub(s, r), sub(p, r)]
      const [uu, uv, vv, uw, vw] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)]
      const flat = uu * vv - uv * uv
      if (flat < 1e-12 * uu * vv) continue
      const t = Math.min(1, Math.max(0, (uv * vw - vv * uw) / flat))
      const from = mix(p, q, t)
      const to = mix(r, s, shareAlong(from, r, s))
      take(mix(p, q, shareAlong(to, p, q)), to)
    }
  }
  // A line that goes through a triangle touches it.
  for (const [lines, bit] of [[linesOf(a), b], [linesOf(b), a]] as const) {
    const [r, s, t] = bit
    if (!r || !s || !t) continue
    const n = cross(sub(s, r), sub(t, r))
    for (const [p, q] of lines) {
      const [h, k] = [dot(sub(p, r), n), dot(sub(q, r), n)]
      if (h * k >= 0) continue
      const hit = mix(p, q, h / (h - k))
      if (gap(ontoTriangle(hit, [r, s, t]), hit) < 1e-9) return { distance: 0, from: hit, to: hit }
    }
  }
  return best
}

/** True surfaces and lines that run past a place: the closest place on each of them to any other. */
function carriers({ skin, kind, index }: Thing, near: Vec): ((p: Vec) => Vec)[] {
  const { solid, faces, edges } = skin
  const found: ((p: Vec) => Vec)[] = []
  if (kind === 'face') {
    const { surface, facets } = nth(faces, index)
    const facet: Facet = nth(solid.facets, nth(facets, 0))
    if (surface.kind !== 'other') {
      found.push((p) => {
        const { distance, normal } = heightOf(facet, p)
        return along(p, normal, -distance)
      })
    }
  }
  const lines = kind === 'edge' ? [nth(edges, index)] : edges.filter(({ faces: beside }) => beside.includes(index))
  for (const edge of lines) {
    const { line, points } = lineOf(skin, edge)
    if (!points.some((p, i) => i > 0 && gap(near, mix(nth(points, i - 1), p, shareAlong(near, nth(points, i - 1), p))) < 0.02)) continue
    if (line.kind === 'line') found.push((p) => mix(nth(points, 0), nth(points, points.length - 1), shareAlong(p, nth(points, 0), nth(points, points.length - 1))))
    if (line.kind === 'circle') {
      found.push((p) => {
        const flat = sub(sub(p, line.center), along({ x: 0, y: 0, z: 0 }, line.direction, dot(sub(p, line.center), line.direction)))
        return dot(flat, flat) > 1e-12 ? along(line.center, unit(flat), line.radius) : near
      })
    }
  }
  return found
}

export function closest(a: Thing, b: Thing): Way {
  const [own, others] = [bitsOf(a), bitsOf(b)]
  const [first, second] = [own[0], others[0]]
  if (!first || !second) throw new Error('Nothing to measure')
  const tree = new Tree(others.map(boxAround))
  let best = between(first, second)
  for (const bit of own) {
    const box = boxAround(bit)
    const room = best.distance
    const grown = { low: { x: box.low.x - room, y: box.low.y - room, z: box.low.z - room }, high: { x: box.high.x + room, y: box.high.y + room, z: box.high.z + room } }
    tree.near(grown, (index) => {
      const way = between(bit, nth(others, index))
      if (way.distance < best.distance) best = way
    })
    if (best.distance === 0) return best
  }

  // Flat pieces are close to the truth. From there the true surfaces take over, as long as that stays on both things.
  const trees = [new Tree(own.map(boxAround)), tree] as const
  const stays = (p: Vec, side: 0 | 1): boolean => {
    let near = false
    trees[side].near({ low: { x: p.x - 0.02, y: p.y - 0.02, z: p.z - 0.02 }, high: { x: p.x + 0.02, y: p.y + 0.02, z: p.z + 0.02 } }, (index) => {
      near ||= gap(p, onto(p, nth(side === 0 ? own : others, index))) < 0.01
    })
    return near
  }
  let exact: Way | null = null
  for (const f of carriers(a, best.from)) {
    for (const g of carriers(b, best.to)) {
      let [from, to] = [f(best.from), g(best.to)]
      for (let i = 0; i < 300; i++) {
        const [next, then] = [f(to), g(f(to))]
        const still = gap(next, from) + gap(then, to) < 1e-12
        ;[from, to] = [next, then]
        if (still) break
      }
      const way = { distance: gap(from, to), from, to }
      if (stays(from, 0) && stays(to, 1) && (!exact || way.distance < exact.distance)) exact = way
    }
  }
  return exact ?? best
}
