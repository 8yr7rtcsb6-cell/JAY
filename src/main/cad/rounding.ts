import type { FeatureOf } from '@shared/cad'
import { combine, gather } from './boolean'
import { areaOf, viewOf, type Spot } from './flat'
import { volumeOf } from './facts'
import { block, turned } from './shapes'
import { boxOf, Builder, moved, planeOf, Refused, type Facet, type Solid } from './solid'
import { heightOf, lineOf, ontoBoth, outOf, skinOf, type Edge, type Line, type Skin } from './skin'
import { piecesFor, type Surface } from './surface'
import { Finder } from './tree'
import {
  add, along, beside, cross, dot, flipped, gap, gapToLine, NEAR, nth, size as lengthOf, sub, times, unit, vec, type Move, type Vec
} from './vec'

/**
 * Rounded and slanted edges.
 *
 * Along a straight or circular edge the cross-section never changes. A ball that touches both faces there leaves
 * an arc, and what lies between arc and corner becomes a tool: cut away from an outer edge, added to an inner one.
 */

/** How far a tool reaches past the faces, so that no paper-thin rest stays on a round one. */
const SPARE = 0.02

/** An edge with a corner, ready to be rounded. */
export interface Sharp {
  index: number
  edge: Edge
  line: Line
  points: Vec[]
  outer: boolean
}

/** Edges with a corner. Where two faces meet smoothly there is nothing to round. */
export function sharpEdges(skin: Skin): Sharp[] {
  return skin.edges.flatMap((edge, index) => {
    const at = edge.beside.length >> 1
    const [left, right] = nth(edge.beside, at).map((facet) => nth(skin.solid.facets, facet)) as [Facet, Facet]
    const [a, b] = [nth(skin.solid.points, nth(edge.ids, at)), nth(skin.solid.points, nth(edge.ids, (at + 1) % edge.ids.length))]
    const p = ontoBoth(left, right, times(add(a, b), 0.5))
    const [n, m] = [outOf(left, p), outOf(right, p)]
    if (dot(n, m) > Math.cos(Math.PI / 180)) return []
    // The left facet's own side runs either way, so its loop decides.
    const forwards = left.loops.some((loop) => loop.some((id, i) => id === edge.ids[at] && loop[(i + 1) % loop.length] === edge.ids[(at + 1) % edge.ids.length]))
    const way = forwards ? sub(b, a) : sub(a, b)
    return [{ index, edge, ...lineOf(skin, edge), outer: dot(m, cross(n, way)) < 0 }]
  })
}

/** The edges a step means. */
export function chosen(skin: Skin, sharp: readonly Sharp[], step: FeatureOf<'fillet' | 'chamfer'>): Sharp[] {
  if (step.edges === 'picked') return nearest(sharp, (step.near ?? []).map(([x, y, z]) => vec(x, y, z)))
  const { low, high } = boxOf(skin.solid)
  const found = sharp.filter(({ line, points }) => {
    if (step.edges === 'vertical') return line.kind === 'line' && Math.abs(Math.abs(line.direction.z) - 1) < 1e-6
    if (step.edges === 'top') return points.every(({ z }) => z > high.z - 1e-4)
    if (step.edges === 'bottom') return points.every(({ z }) => z < low.z + 1e-4)
    return true
  })
  if (found.length === 0) throw new Refused('no-edges')
  return found
}
function nearest(sharp: readonly Sharp[], places: readonly Vec[]): Sharp[] {
  const found = new Set<Sharp>()
  for (const place of places) {
    let [best, least] = [null as Sharp | null, Infinity]
    for (const entry of sharp) {
      // An edge that became shorter or longer since still runs through the same place.
      const near = entry.points.some((p, i) => i > 0 && gapToLine(place, nth(entry.points, i - 1), p) < 0.05)
      const far = gap(entry.line.middle, place)
      if (near && far < least) [best, least] = [entry, far]
    }
    if (!best) throw new Refused('edge-gone')
    found.add(best)
  }
  return [...found]
}

export function roundEdges(solid: Solid, step: FeatureOf<'fillet' | 'chamfer'>): Solid {
  let result = solid
  let current = skinOf(result)
  let sharp = sharpEdges(current)
  let [now, later] = inOrder(current, sharp, spread(sharp, chosen(current, sharp, step)))
  /** The same edges again, after the body has changed. */
  const again = (places: readonly Vec[]): Sharp[] => {
    current = skinOf(result)
    sharp = sharpEdges(current)
    return spread(sharp, nearest(sharp, places))
  }
  const places = (entries: readonly Sharp[]): Vec[] => entries.map(({ line }) => line.middle)
  for (let round = 0; ; round++) {
    const finer = finerFor(current, now, step)
    if (finer) {
      const [first, rest] = [places(now), places(later)]
      result = finer
      now = again(first)
      later = rest.length > 0 ? nearest(sharp, rest) : []
    }
    result = apply(current, now, step)
    if (later.length === 0) return result
    if (round > 4) throw new Refused('size-too-large')
    const rest = again(places(later))
    ;[now, later] = inOrder(current, sharp, rest)
  }
}

/**
 * Where a straight tool will touch a cylinder, the cylinder gets a corner more, exactly on the true surface.
 * Otherwise the tool would leave a step of a few thousandths there. Null when nothing has to change.
 */
function finerFor(skin: Skin, now: readonly Sharp[], step: FeatureOf<'fillet' | 'chamfer'>): Solid | null {
  const finder = new Finder(skin.solid)
  let points: Vec[] | null = null
  let facets = skin.solid.facets
  for (const entry of now) {
    if (entry.line.kind !== 'line') continue
    const { at, x, y, contacts } = sectionOf(skin, finder, entry, step.size, step.do === 'chamfer', 1, true)
    const middle = sub(entry.line.middle, at)
    contacts.forEach((contact, side) => {
      const { surface } = nth(skin.faces, entry.edge.faces[side === 0 ? 0 : 1])
      if (surface.kind !== 'cylinder') return
      const p = add(add(at, middle), add(times(x, contact.u), times(y, contact.v)))
      const solid = { points: points ?? skin.solid.points, facets }
      const split = splitAt(solid, surface, p)
      if (split) ({ points, facets } = { points: [...split.points], facets: split.facets })
    })
  }
  return points ? { points, facets } : null
}

/** Divides the facet of a cylinder that a place on its true surface belongs to, along the axis. */
function splitAt(solid: Solid, surface: Extract<Surface, { kind: 'cylinder' }>, p: Vec): Solid | null {
  const { origin, axis } = surface
  const spoke = unit(along(sub(p, origin), axis, -dot(sub(p, origin), axis)))
  const across = cross(axis, spoke)
  const offOf = (id: number): number => dot(sub(nth(solid.points, id), origin), across)
  const height = dot(p, axis)
  const index = solid.facets.findIndex((facet) => {
    const [loop, more] = facet.loops
    if (!loop || more || facet.surface !== surface || !loop.every((id) => dot(sub(nth(solid.points, id), origin), spoke) > 0)) return false
    const heights = loop.map((id) => dot(nth(solid.points, id), axis))
    const offs = loop.map(offOf)
    return Math.min(...offs) < -1e-5 && Math.max(...offs) > 1e-5 && Math.min(...heights) < height && Math.max(...heights) > height
  })
  const facet = solid.facets[index]
  const loop = facet?.loops[0]
  if (!facet || !loop) return null
  const crossed = loop.flatMap((a, i) => {
    const b = nth(loop, (i + 1) % loop.length)
    return offOf(a) > 0 !== offOf(b) > 0 ? [{ a, b, i }] : []
  })
  const [first, second] = crossed
  if (crossed.length !== 2 || !first || !second) return null
  const points = [...solid.points]
  const partners = new Map<number, { a: number; b: number; id: number }[]>()
  for (const { a, b } of crossed) {
    const partner = solid.facets.findIndex((other, at) => at !== index && other.loops.some((ids) => ids.some((id, i) => id === b && ids[(i + 1) % ids.length] === a)))
    const other = solid.facets[partner]
    // Only a flat neighbour stays as it is when a corner moves within its plane.
    if (other?.surface.kind !== 'plane') return null
    const [h, k] = [offOf(a), offOf(b)]
    const q = ontoBoth(facet, other, along(nth(points, a), sub(nth(points, b), nth(points, a)), h / (h - k)))
    points.push(q)
    partners.set(partner, [...(partners.get(partner) ?? []), { a, b, id: points.length - 1 }])
  }
  const [one, two] = [points.length - 2, points.length - 1]
  const halves = [
    [one, ...loop.slice(first.i + 1, second.i + 1), two],
    [two, ...loop.slice(second.i + 1), ...loop.slice(0, first.i + 1), one]
  ]
  const facets = solid.facets.flatMap((entry, at) => {
    if (at === index) {
      return halves.flatMap((ids) => {
        const plane = planeOf(ids.map((id) => nth(points, id)))
        return plane ? [{ surface, ...plane, loops: [ids] }] : []
      })
    }
    const inserts = partners.get(at)
    if (!inserts) return [entry]
    const loops = entry.loops.map((ids) =>
      ids.flatMap((id, i) => {
        const found = inserts.find(({ a, b }) => id === b && ids[(i + 1) % ids.length] === a)
        return found ? [id, found.id] : [id]
      })
    )
    return [{ ...entry, loops }]
  })
  return { points, facets }
}

const endsOf = ({ edge }: Sharp): number[] => (edge.closed ? [] : [nth(edge.ids, 0), nth(edge.ids, edge.ids.length - 1)])
/** The direction in which an edge leaves one of its ends. */
function leaving({ edge, line, points }: Sharp, id: number): Vec {
  const start = edge.ids[0] === id
  const p = nth(points, start ? 0 : points.length - 1)
  if (line.kind === 'line') return start ? line.direction : flipped(line.direction)
  const next = nth(points, start ? 1 : points.length - 2)
  if (line.kind === 'other') return unit(sub(next, p))
  const tangent = unit(cross(line.direction, sub(p, line.center)))
  return dot(tangent, sub(next, p)) < 0 ? flipped(tangent) : tangent
}
const goesOn = (a: Sharp, b: Sharp, id: number): boolean => a.outer === b.outer && dot(leaving(a, id), leaving(b, id)) < -Math.cos(Math.PI / 180)

function byEnd(entries: readonly Sharp[]): Map<number, Sharp[]> {
  const found = new Map<number, Sharp[]>()
  for (const entry of entries) for (const id of new Set(endsOf(entry))) found.set(id, [...(found.get(id) ?? []), entry])
  return found
}
/** An edge that goes on smoothly is rounded all along. */
function spread(sharp: readonly Sharp[], picked: readonly Sharp[]): Sharp[] {
  const ends = byEnd(sharp)
  const found = new Set(picked)
  const open = [...picked]
  for (let entry = open.pop(); entry; entry = open.pop()) {
    for (const id of endsOf(entry)) {
      for (const next of ends.get(id) ?? []) {
        if (next === entry || found.has(next) || !goesOn(entry, next, id)) continue
        found.add(next)
        open.push(next)
      }
    }
  }
  return [...found]
}

const facesAt = (skin: Skin, id: number): number[] => {
  const known = corners.get(skin) ?? new Map<number, Set<number>>()
  if (!corners.has(skin)) {
    corners.set(skin, known)
    skin.solid.facets.forEach(({ loops }, facet) => {
      for (const corner of loops.flat()) known.set(corner, (known.get(corner) ?? new Set()).add(nth(skin.faceOf, facet)))
    })
  }
  return [...(known.get(id) ?? [])]
}
const corners = new WeakMap<Skin, Map<number, Set<number>>>()
/** The facet of a flat face. */
function flatFacet({ solid, faces }: Skin, face: number): Facet | null {
  const { surface, facets } = nth(faces, face)
  return surface.kind === 'plane' ? nth(solid.facets, nth(facets, 0)) : null
}

/** Three flat faces and three edges of one sort: a ball fits into such a corner. */
const isBallCorner = (skin: Skin, id: number, there: readonly Sharp[]): boolean => {
  const faces = facesAt(skin, id)
  return there.length === 3 && faces.length === 3 && faces.every((face) => flatFacet(skin, face)) && there.every(({ outer, line }) => outer === there[0]?.outer && line.kind === 'line')
}

/** At some corners one edge has to go first. Afterwards the others run smoothly around it. */
function inOrder(skin: Skin, sharp: readonly Sharp[], all: Sharp[]): [Sharp[], Sharp[]] {
  const first = new Set<Sharp>()
  for (const [id, there] of byEnd(all)) {
    const outer = there.filter((entry) => entry.outer)
    const inner = there.filter((entry) => !entry.outer)
    if (outer.length > 0 && inner.length > 0) (outer.length <= inner.length ? outer : inner).forEach((entry) => first.add(entry))
    else if (there.length >= 3 && !isBallCorner(skin, id, there)) {
      const upright = there.find((entry) => {
        const others = facesAt(skin, id).filter((face) => !entry.edge.faces.includes(face))
        const facet = others.length === 1 ? flatFacet(skin, nth(others, 0)) : null
        return entry.line.kind === 'line' && facet !== null && Math.abs(dot(facet.normal, entry.line.direction)) > 1 - 1e-9
      })
      if (!upright) throw new Refused('corner-too-hard')
      first.add(upright)
    }
  }
  if (first.size === 0) return [all, []]
  let now = all.filter((entry) => first.has(entry))
  // Smooth neighbours belong together.
  now = spread(sharp, now)
  if (now.some(({ outer }) => outer) && now.some(({ outer }) => !outer)) {
    const mixed = [...byEnd(now).values()].some((there) => there.some(({ outer }) => outer) && there.some(({ outer }) => !outer))
    if (mixed) now = now.filter(({ outer }) => outer)
  }
  return [now, all.filter((entry) => !now.includes(entry))]
}

/** What a face looks like in the cross-section: a straight line or a circle through the edge at (0, 0). */
interface Trace {
  /** Out of the material. */
  out: Spot
  circle: { at: Spot; radius: number; sign: 1 | -1 } | null
}
interface Section {
  /** The edge's place, and the flat directions of the cross-section there. */
  at: Vec
  x: Vec
  y: Vec
  way: Vec
  /** The outline of the tool, and how many of its first sides are the new surface. */
  outline: Spot[]
  fresh: number
  center: Spot | null
  contacts: [Spot, Spot]
}

const plus = (a: Spot, b: Spot, k = 1): Spot => ({ u: a.u + b.u * k, v: a.v + b.v * k })
const inner = (a: Spot, b: Spot): number => a.u * b.u + a.v * b.v
const far = (a: Spot): number => Math.hypot(a.u, a.v)

function sectionOf(skin: Skin, finder: Finder, sharp: Sharp, size: number, slanted: boolean, pieces: number, exact = false): Section {
  const { edge, line, outer } = sharp
  if (line.kind === 'other') throw new Refused('edge-shape')
  const { facets, points } = skin.solid
  const [left, right] = nth(edge.beside, 0).map((facet) => nth(facets, facet)) as [Facet, Facet]
  const corner = nth(points, nth(edge.ids, 0))
  const at = line.kind === 'circle' ? ontoBoth(left, right, corner) : corner
  const whole = sub(nth(points, nth(edge.ids, edge.ids.length - 1)), at)
  const way = line.kind === 'line' ? line.direction : unit(cross(line.direction, sub(at, line.center)))
  const x = line.kind === 'line' ? beside(way) : unit(sub(at, line.center))
  const y = cross(way, x)
  const flat = (p: Vec): Spot => ({ u: dot(sub(p, at), x), v: dot(sub(p, at), y) })

  const traceOf = (facet: Facet): Trace => {
    const { surface } = facet
    const normal = outOf(facet, at)
    const out = { u: dot(normal, x), v: dot(normal, y) }
    const round = (center: Vec, radius: number): Trace => ({ out, circle: { at: flat(center), radius, sign: dot(sub(at, center), normal) > 0 ? 1 : -1 } })
    // Around the same axis as the edge, or along it. Anything else changes its cross-section on the way.
    const follows = (axis: Vec): boolean => lengthOf(cross(axis, way)) < 1e-6
    const shares = (origin: Vec, axis: Vec): boolean =>
      line.kind === 'circle' && lengthOf(cross(axis, line.direction)) < 1e-6 && lengthOf(cross(sub(origin, line.center), line.direction)) < 1e-4
    switch (surface.kind) {
      case 'plane':
        if (Math.abs(dot(normal, way)) > 1e-6 || (line.kind === 'circle' && lengthOf(cross(normal, line.direction)) > 1e-6)) break
        return { out, circle: null }
      case 'cylinder':
        if (line.kind === 'line' && follows(surface.axis)) return round(along(surface.origin, surface.axis, dot(sub(at, surface.origin), surface.axis)), surface.radius)
        if (shares(surface.origin, surface.axis)) return { out, circle: null }
        break
      case 'cone':
        if (shares(surface.origin, surface.axis)) return { out, circle: null }
        break
      case 'sphere':
        if (line.kind === 'circle' && lengthOf(cross(sub(surface.origin, line.center), line.direction)) < 1e-4) return round(surface.origin, surface.radius)
        break
      case 'torus':
        if (shares(surface.origin, surface.axis)) return round(along(surface.origin, x, surface.radius), surface.minor)
        break
      default:
    }
    throw new Refused('edge-shape')
  }
  const traces = [traceOf(left), traceOf(right)] as const
  const inwards = outer ? -1 : 1
  /** The way into a face, starting at the edge. */
  const into = traces.map(({ out }, i) => {
    const other = nth(traces, 1 - i).out
    const away = { u: -out.v, v: out.u }
    // On an outer edge the face goes to where the other one's back is, on an inner edge to its front.
    return inner(away, other) * inwards > 0 ? away : plus({ u: 0, v: 0 }, away, -1)
  })

  let contacts: [Spot, Spot]
  let center: Spot | null = null
  if (slanted) {
    contacts = traces.map(({ circle }, i) => {
      const go = nth(into, i)
      if (!circle) return plus({ u: 0, v: 0 }, go, size)
      if (size >= circle.radius) throw new Refused('size-too-large')
      const angle = size / circle.radius
      const start = plus({ u: 0, v: 0 }, circle.at, -1)
      return plus(plus(circle.at, start, Math.cos(angle)), go, circle.radius * Math.sin(angle))
    }) as [Spot, Spot]
  } else {
    const middle = ballBetween(traces, inwards * size)
    center = middle
    contacts = traces.map(({ out, circle }) => {
      if (!circle) return plus(middle, out, -inwards * size)
      const spoke = plus(middle, circle.at, -1)
      return plus(circle.at, spoke, circle.radius / far(spoke))
    }) as [Spot, Spot]
  }
  contacts = contacts.map((contact, i) => {
    if (exact || !nth(traces, i).circle) return contact
    // A little lower on a flat facet than on the true surface, so that no step of a few thousandths is left there.
    const normal = plus({ u: 0, v: 0 }, plus(contact, nth(traces, i).circle?.at ?? contact, -1), nth(traces, i).circle?.sign ?? 1)
    const way = add(times(x, normal.u / far(normal)), times(y, normal.v / far(normal)))
    const middle = line.kind === 'line' ? times(whole, 0.5) : vec(0, 0, 0)
    const from = along(add(add(at, middle), add(times(x, contact.u), times(y, contact.v))), way, SPARE)
    const hit = finder.first(from, flipped(way), 0)
    return hit && hit.distance < 2 * SPARE ? plus(contact, normal, (SPARE - hit.distance) / far(normal)) : contact
  }) as [Spot, Spot]
  // The ball may have found another place where the faces come close.
  if (contacts.some((contact, i) => inner(contact, nth(into, i)) <= NEAR)) throw new Refused('size-too-large')

  const [a, b] = contacts
  const outline: Spot[] = [a]
  if (center) {
    const [from, to] = [plus(a, center, -1), plus(b, center, -1)]
    const angle = Math.atan2(from.u * to.v - from.v * to.u, inner(from, to))
    for (let i = 1; i < pieces; i++) {
      const [c, s] = [Math.cos((angle * i) / pieces), Math.sin((angle * i) / pieces)]
      outline.push({ u: center.u + from.u * c - from.v * s, v: center.v + from.u * s + from.v * c })
    }
  }
  const fresh = outline.length
  outline.push(b)
  // Back to the first contact, a little behind both faces.
  const spare = -inwards * SPARE
  const behind = (trace: Trace, contact: Spot): Spot[] => {
    if (!trace.circle) return [plus(contact, trace.out, spare)]
    const { at: middle, radius, sign } = trace.circle
    const [from, to] = [plus(contact, middle, -1), plus({ u: 0, v: 0 }, middle, -1)]
    const angle = Math.atan2(from.u * to.v - from.v * to.u, inner(from, to))
    const steps = Math.max(1, Math.ceil((Math.abs(angle) / (2 * Math.PI)) * piecesFor(radius)))
    return Array.from({ length: steps }, (_, i) => {
      const [c, s] = [Math.cos((angle * i) / steps), Math.sin((angle * i) / steps)]
      const k = (radius + sign * spare) / radius
      return { u: middle.u + (from.u * c - from.v * s) * k, v: middle.v + (from.u * s + from.v * c) * k }
    })
  }
  const [p, q] = [traces[0].out, traces[1].out]
  const lean = inner(p, q)
  const tip = plus(plus({ u: 0, v: 0 }, p, spare / (1 + lean)), q, spare / (1 + lean))
  outline.push(...behind(traces[1], b), tip, ...behind(traces[0], a).reverse())
  return { at, x, y, way, outline, fresh, center, contacts }
}

/** The middle of a ball that touches both faces. The offset is negative inside the material. */
function ballBetween(traces: readonly [Trace, Trace], offset: number): Spot {
  const candidates: Spot[] = []
  const lines = traces.filter(({ circle }) => !circle)
  const rings = traces.flatMap(({ circle }) => {
    if (!circle) return []
    const radius = circle.radius + circle.sign * offset
    if (radius < NEAR) throw new Refused('size-too-large')
    return [{ at: circle.at, radius }]
  })
  const [first, second] = lines
  const [ring, other] = rings
  if (first && second) {
    const [a, b] = [first.out, second.out]
    const flat = a.u * b.v - a.v * b.u
    candidates.push({ u: (offset * (b.v - a.v)) / flat, v: (offset * (a.u - b.u)) / flat })
  } else if (first && ring) {
    const height = inner(first.out, ring.at) - offset
    const foot = plus(ring.at, first.out, -height)
    const half = Math.sqrt(ring.radius ** 2 - height ** 2)
    const way = { u: -first.out.v, v: first.out.u }
    candidates.push(plus(foot, way, half), plus(foot, way, -half))
  } else if (ring && other) {
    const between = plus(other.at, ring.at, -1)
    const distance = far(between)
    const share = (distance ** 2 + ring.radius ** 2 - other.radius ** 2) / (2 * distance)
    const half = Math.sqrt(ring.radius ** 2 - share ** 2)
    const way = plus({ u: 0, v: 0 }, between, 1 / distance)
    const foot = plus(ring.at, way, share)
    candidates.push(plus(foot, { u: -way.v, v: way.u }, half), plus(foot, { u: -way.v, v: way.u }, -half))
  }
  const [best] = candidates.filter(({ u, v }) => Number.isFinite(u) && Number.isFinite(v)).sort((a, b) => far(a) - far(b))
  if (!best) throw new Refused('size-too-large')
  return best
}

interface Plane {
  at: Vec
  normal: Vec
}
/** How a tool ends at a corner. */
type End =
  | { kind: 'here' }
  | { kind: 'plane'; plane: Plane }
  | { kind: 'round'; surface: Extract<Surface, { kind: 'cylinder' }>; inside: boolean }

function apply(skin: Skin, now: readonly Sharp[], step: FeatureOf<'fillet' | 'chamfer'>): Solid {
  const { size } = step
  const slanted = step.do === 'chamfer'
  // Enough pieces for the widest arc there can be, and the same for all, so that tools fit together.
  const pieces = slanted ? 1 : Math.max(4, Math.ceil(piecesFor(size) / 4))
  const finder = new Finder(skin.solid)
  const sections = new Map(now.map((entry) => [entry, sectionOf(skin, finder, entry, size, slanted, pieces)]))
  const ends = byEnd(now)
  const tools: Record<'outer' | 'inner', Solid[]> = { outer: [], inner: [] }

  const balls = new Map<number, Map<Sharp, Plane>>()
  for (const [id, there] of ends) {
    if (!isBallCorner(skin, id, there)) continue
    const corner = cornerTool(skin, id, there, sections, slanted, size, pieces)
    balls.set(id, corner.planes)
    tools[there[0]?.outer ? 'outer' : 'inner'].push(corner.tool)
  }
  const contacts: Vec[] = []
  for (const entry of now) {
    const section = sections.get(entry)
    if (!section) continue
    tools[entry.outer ? 'outer' : 'inner'].push(edgeTool(skin, entry, section, (id) => endAt(skin, entry, id, ends.get(id) ?? [], balls), size, contacts))
  }
  let result = skin.solid
  const before = volumeOf(result)
  if (tools.outer.length > 0) result = combine(result, gather(tools.outer), 'cut')
  if (tools.inner.length > 0) result = combine(result, gather(tools.inner), 'add')
  const after = volumeOf(result)
  if (result.facets.length === 0 || after < NEAR || Math.abs(after - before) < 1e-9) throw new Refused('size-too-large')
  // The new surface has to end on the faces it starts from. When it doesn't, the size doesn't fit.
  const made = new Finder(result)
  for (const p of contacts) if (!isOnSkin(made, p)) throw new Refused('size-too-large')
  return result
}

function isOnSkin(finder: Finder, p: Vec): boolean {
  const room = vec(SPARE, SPARE, SPARE)
  let found = false
  finder.tree.near({ low: sub(p, room), high: add(p, room) }, (index) => {
    const facet = finder.facet(index)
    if (found || Math.abs(dot(facet.normal, p) - facet.level) > SPARE / 2) return
    found = finder.region(index).where(viewOf(facet.normal)(p), SPARE) !== 'out'
  })
  return found
}

function endAt(skin: Skin, entry: Sharp, id: number, there: readonly Sharp[], balls: ReadonlyMap<number, ReadonlyMap<Sharp, Plane>>): End {
  const at = nth(skin.solid.points, id)
  const ball = balls.get(id)?.get(entry)
  if (ball) return { kind: 'plane', plane: ball }
  const others = there.filter((other) => other !== entry)
  if (others.some((other) => goesOn(entry, other, id))) return { kind: 'here' }
  const [other] = others
  const way = leaving(entry, id)
  if (other && others.length === 1 && other.outer === entry.outer) {
    const shared = entry.edge.faces.find((face) => other.edge.faces.includes(face))
    const facet = shared === undefined ? null : nth(skin.solid.facets, nth(nth(skin.faces, shared).facets, 0))
    // Where the face's own corner points outwards, both tools simply go on to the next wall.
    if (shared !== undefined && facet && dot(leaving(other, id), intoFace(skin, entry, shared, id)) < 0) {
      // Around the other sort of corner they meet like the sides of a picture frame.
      const half = unit(add(way, leaving(other, id)))
      return { kind: 'plane', plane: { at, normal: unit(cross(outOf(facet, at), half)) } }
    }
  }
  const rest = facesAt(skin, id).filter((face) => !entry.edge.faces.includes(face))
  // A smooth neighbour of one of the edge's own faces isn't in the way.
  const own = entry.edge.faces.map((face) => outOf(nth(skin.solid.facets, facetAt(skin, face, id)), at))
  const inWay = rest.filter((face) => {
    const normal = outOf(nth(skin.solid.facets, facetAt(skin, face, id)), at)
    return !own.some((mine) => dot(mine, normal) > Math.cos(Math.PI / 180))
  })
  const [face] = inWay
  if (face === undefined || inWay.length > 1) return { kind: 'here' }
  const flat = flatFacet(skin, face)
  if (flat) return Math.abs(dot(flat.normal, way)) < 0.05 ? { kind: 'here' } : { kind: 'plane', plane: { at, normal: flat.normal } }
  const { surface } = nth(skin.faces, face)
  if (surface.kind !== 'cylinder') return { kind: 'here' }
  return { kind: 'round', surface, inside: heightOf(nth(skin.solid.facets, facetAt(skin, face, id)), along(at, way, 0.05)).distance < 0 }
}
/** The way from an edge into one of its faces, at one of its ends. */
function intoFace({ solid }: Skin, { edge }: Sharp, face: number, id: number): Vec {
  const last = edge.ids[0] !== id
  const at = last ? edge.beside.length - 1 : 0
  const [from, to] = [nth(edge.ids, at), nth(edge.ids, at + 1)]
  const facet = nth(solid.facets, nth(nth(edge.beside, at), edge.faces[0] === face ? 0 : 1))
  const forwards = facet.loops.some((loop) => loop.some((corner, i) => corner === from && loop[(i + 1) % loop.length] === to))
  const way = unit(sub(nth(solid.points, to), nth(solid.points, from)))
  return cross(facet.normal, forwards ? way : flipped(way))
}
/** A facet of a face at one of its corners. */
const facetAt = ({ solid, faces }: Skin, face: number, id: number): number => {
  const { facets } = nth(faces, face)
  return facets.find((facet) => nth(solid.facets, facet).loops.some((loop) => loop.includes(id))) ?? nth(facets, 0)
}

const slide = (p: Vec, way: Vec, { at, normal }: Plane): Vec => along(p, way, dot(sub(at, p), normal) / dot(way, normal))
const lift = ({ at, x, y }: Section, { u, v }: Spot): Vec => along(along(at, x, u), y, v)

function edgeTool(skin: Skin, entry: Sharp, section: Section, endOf: (id: number) => End, size: number, contacts: Vec[]): Solid {
  const { edge, line, points } = entry
  const { outline, fresh, center, way } = section
  const builder = new Builder()
  const reversed = areaOf(outline) < 0
  const here = outline.map((spot) => lift(section, spot))
  const surfaceOf = (side: number, surface: Surface): Surface => (side < fresh ? surface : { kind: 'plane' })
  /** Skins the space between neighbouring sections. */
  const cover = (sections: readonly Vec[][], surface: Surface, closed: boolean): Solid => {
    const [first, last] = [nth(sections, 0), nth(sections, sections.length - 1)]
    const face = (kind: Surface, loop: Vec[]): void => builder.face(kind, reversed ? loop.toReversed() : loop)
    if (!closed) {
      face({ kind: 'plane' }, first.toReversed())
      face({ kind: 'plane' }, last)
    }
    for (let k = 0; k < (closed ? sections.length : sections.length - 1); k++) {
      const [low, high] = [nth(sections, k), nth(sections, (k + 1) % sections.length)]
      for (let i = 0; i < outline.length; i++) {
        const j = (i + 1) % outline.length
        face(surfaceOf(i, surface), [nth(low, i), nth(low, j), nth(high, j), nth(high, i)])
      }
    }
    return builder.build()
  }
  const ends = edge.closed ? [] : [edge.ids[0], edge.ids[edge.ids.length - 1]].map((id) => endOf(id ?? 0))
  const extra = 2 * size + 1

  if (line.kind === 'line') {
    const surface: Surface = center ? { kind: 'cylinder', origin: lift(section, center), axis: way, radius: size } : { kind: 'plane' }
    const sections = ends.map((end, i) => {
      const p = nth(points, i === 0 ? 0 : points.length - 1)
      const out = i === 0 ? -1 : 1
      const plane = end.kind === 'plane' ? end.plane : { at: end.kind === 'round' ? along(p, way, extra * out) : p, normal: way }
      return here.map((corner) => slide(corner, way, plane))
    })
    const [first, last] = [nth(sections, 0), nth(sections, 1)]
    // Ends that pass each other: two corners need more room than the edge has.
    if (first.some((p, i) => dot(sub(nth(last, i), p), way) < -NEAR)) throw new Refused('size-too-large')
    for (const i of [0, fresh]) contacts.push(times(add(nth(first, i), nth(last, i)), 0.5))
    const tool = cover(sections, surface, false)
    return ends.reduce((body, end) => (end.kind === 'round' ? againstRound(body, end) : body), tool)
  }

  if (line.kind !== 'circle') throw new Refused('edge-shape')
  const { center: middle, direction: axis } = line
  const start = section.x
  const other = cross(axis, start)
  const angleOf = (p: Vec): number => Math.atan2(dot(sub(p, middle), other), dot(sub(p, middle), start))
  // The section was taken at the edge's first corner. From there it goes round one way or the other.
  const corners = edge.ids.map((id) => nth(skin.solid.points, id))
  const turnsUp = angleOf(nth(corners, 1)) > 0
  const angles = corners.map((p, i) => {
    if (i === 0) return 0
    const angle = angleOf(p)
    return turnsUp ? (angle < NEAR ? angle + 2 * Math.PI : angle) : angle > -NEAR ? angle - 2 * Math.PI : angle
  })
  // Corners made by a cut lie on a facet, a little beside the true circle. The tool follows them.
  const offsets = corners.map((p, i) => {
    const angle = nth(angles, i)
    const from = sub(section.at, middle)
    const [u, w] = [dot(from, start), dot(from, axis)]
    return sub(p, along(along(along(middle, start, u * Math.cos(angle)), other, u * Math.sin(angle)), axis, w))
  })
  if (!turnsUp) {
    angles.reverse()
    offsets.reverse()
  }
  const cuts: { end: End; first: boolean; angle: number }[] = []
  const span = edge.closed ? 2 * Math.PI : nth(angles, angles.length - 1) - nth(angles, 0)
  if (!edge.closed) {
    const inTurn = turnsUp ? ends : ends.toReversed()
    const more = Math.min(extra / Math.max(line.radius - extra, line.radius / 4), (2 * Math.PI - span) / 2 - 0.01, Math.PI / 3)
    inTurn.forEach((end, i) => {
      if (end.kind === 'here' || more <= 0) return
      // Ends in the plane the section lies in need no cutting.
      const angle = nth(angles, i === 0 ? 0 : angles.length - 1)
      const tangent = add(times(start, -Math.sin(angle)), times(other, Math.cos(angle)))
      if (end.kind === 'plane' && Math.abs(dot(end.plane.normal, tangent)) > 1 - 1e-9) return
      cuts.push({ end, first: i === 0, angle })
      const steps = Math.ceil(more / (Math.PI / 24))
      for (let k = 1; k <= steps; k++) {
        if (i === 0) {
          angles.unshift(angle - (more * k) / steps)
          offsets.unshift(nth(offsets, 0))
        } else {
          angles.push(angle + (more * k) / steps)
          offsets.push(nth(offsets, offsets.length - 1))
        }
      }
    })
  }
  const turnedBy = (angle: number, offset: Vec): Vec[] => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    return here.map((p) => {
      const from = sub(p, middle)
      const [u, v, w] = [dot(from, start), dot(from, other), dot(from, axis)]
      if (u < -SPARE * 2) throw new Refused('size-too-large')
      return add(offset, along(along(along(middle, start, u * c - v * s), other, u * s + v * c), axis, w))
    })
  }
  const spotOf = (spot: Spot): { u: number; w: number } => {
    const from = sub(lift(section, spot), middle)
    return { u: dot(from, start), w: dot(from, axis) }
  }
  let surface: Surface
  if (center) {
    const { u, w } = spotOf(center)
    const origin = along(middle, axis, w)
    surface = Math.abs(u) < 1e-5 ? { kind: 'sphere', origin, radius: size } : { kind: 'torus', origin, axis, radius: u, minor: size }
    if (u < -1e-5) throw new Refused('size-too-large')
  } else {
    const [a, b] = section.contacts.map(spotOf) as [{ u: number; w: number }, { u: number; w: number }]
    if (Math.min(a.u, b.u) < -NEAR) throw new Refused('size-too-large')
    if (Math.abs(a.w - b.w) < NEAR) surface = { kind: 'plane' }
    else if (Math.abs(a.u - b.u) < NEAR) surface = { kind: 'cylinder', origin: middle, axis, radius: a.u }
    else {
      const slope = (b.u - a.u) / (b.w - a.w)
      surface = { kind: 'cone', origin: along(middle, axis, a.w - a.u / slope), axis, slope }
    }
  }
  const half = angles.length >> 1
  const inMiddle = turnedBy(nth(angles, half), nth(offsets, half))
  contacts.push(nth(inMiddle, 0), nth(inMiddle, fresh))
  // Seen along the axis the sections follow each other the same way as along `way` when the turn goes up.
  const upwards = dot(cross(axis, start), way) > 0
  const sections = angles.map((angle, i) => turnedBy(angle, nth(offsets, i)))
  const tool = cover(upwards ? sections : sections.toReversed(), surface, edge.closed)
  // Each end is cut on its own half, because a plane may well meet the other one again.
  return cuts.reduce((body, { end, first, angle }) => {
    if (end.kind === 'round') return againstRound(body, end)
    if (end.kind !== 'plane') return body
    const { normal, at } = end.plane
    const tangent = add(times(start, -Math.sin(angle)), times(other, Math.cos(angle)))
    const onwards = first ? flipped(tangent) : tangent
    const out = dot(onwards, normal) < 0 ? flipped(normal) : normal
    const reach = 4 * extra + 4 * line.radius
    const near = Math.min(extra / line.radius, span / 2)
    const inner = angle + (first ? near : -near)
    const edgeWay = add(times(start, -Math.sin(inner)), times(other, Math.cos(inner)))
    const from = along(along(middle, start, line.radius * Math.cos(inner)), other, line.radius * Math.sin(inner))
    const there = wall(from, first ? flipped(edgeWay) : edgeWay, reach)
    return combine(body, combine(wall(at, out, reach), there, 'overlap'), 'cut')
  }, tool)
}

/** A big block on one side of a plane. */
function wall(at: Vec, out: Vec, reach: number): Solid {
  const x = beside(out)
  const y = cross(out, x)
  const rows: Move['rows'] = [vec(x.x, y.x, out.x), vec(x.y, y.y, out.y), vec(x.z, y.z, out.z)]
  return moved(block(vec(-reach, -reach, 0), vec(reach, reach, reach)), { rows, shift: at })
}
function againstRound(tool: Solid, { surface, inside }: Extract<End, { kind: 'round' }>): Solid {
  const { low, high } = boxOf(tool)
  const reach = gap(low, high) + 1
  const middle = dot(sub(times(add(low, high), 0.5), surface.origin), surface.axis)
  const { origin, axis, radius } = surface
  const spot = (u: number, v: number): Spot => ({ u, v })
  const outline = [spot(0, middle - reach), spot(radius, middle - reach), spot(radius, middle + reach), spot(0, middle + reach)].map((from) => ({ from, arc: null }))
  return combine(tool, turned(outline, { origin, axis, start: beside(axis) }), inside ? 'overlap' : 'cut')
}

/** Where three rounded edges of flat faces meet: a piece of a ball, or a slanted triangle. */
function cornerTool(
  skin: Skin, id: number, there: readonly Sharp[], sections: ReadonlyMap<Sharp, Section>, slanted: boolean, size: number, pieces: number
): { tool: Solid; planes: Map<Sharp, Plane> } {
  const at = nth(skin.solid.points, id)
  const outer = there[0]?.outer ?? true
  const inwards = outer ? -1 : 1
  const faces = facesAt(skin, id)
  const normals = faces.map((face) => flatFacet(skin, face)?.normal ?? vec(0, 0, 1)) as [Vec, Vec, Vec]
  /** The place at given heights over the three faces. */
  const over = (height: number): Vec => {
    const [a, b, c] = normals
    const whole = dot(a, cross(b, c))
    if (Math.abs(whole) < 1e-6) throw new Refused('corner-too-hard')
    return along(at, add(add(cross(b, c), cross(c, a)), cross(a, b)), height / whole)
  }
  const middle = over(inwards * size)
  /** Where the new surface touches each face. */
  const feet = faces.map((face, i) => {
    if (!slanted) return along(middle, nth(normals, i), -inwards * size)
    const [a, b] = there.filter(({ edge }) => edge.faces.includes(face)).map((entry) => leaving(entry, id)) as [Vec, Vec]
    return along(at, add(a, b), size / lengthOf(cross(a, b)))
  })
  const tip = over(-inwards * SPARE)
  const builder = new Builder()
  const face = (surface: Surface, loop: Vec[], out: Vec): void => {
    const [a, b, c] = [nth(loop, 0), nth(loop, 1), nth(loop, 2)]
    let normal = cross(sub(b, a), sub(c, a))
    for (let i = 2; i + 1 < loop.length; i++) normal = add(normal, cross(sub(nth(loop, i), a), sub(nth(loop, i + 1), a)))
    builder.face(surface, dot(normal, out) < 0 ? loop.toReversed() : loop)
  }
  const planes = new Map<Sharp, Plane>()
  const tips = new Map<Sharp, Vec>()
  const arcs = new Map<Sharp, Vec[]>()
  const behind = feet.map((foot, i) => along(foot, nth(normals, i), -inwards * SPARE))
  for (const entry of there) {
    const section = sections.get(entry)
    if (!section) continue
    const [j, k] = entry.edge.faces.map((index) => faces.indexOf(index)) as [number, number]
    const way = leaving(entry, id)
    const across = cross(sub(nth(feet, k), nth(feet, j)), cross(way, sub(nth(feet, k), nth(feet, j))))
    const plane = { at: nth(feet, j), normal: unit(across) }
    planes.set(entry, plane)
    const placed = section.outline.map((spot) => slide(lift(section, spot), section.way, plane))
    face({ kind: 'plane' }, placed, way)
    tips.set(entry, slide(tip, way, plane))
    arcs.set(entry, placed.slice(0, section.fresh + 1))
  }
  faces.forEach((index, i) => {
    const [a, b] = there.filter(({ edge }) => edge.faces.includes(index)).map((entry) => tips.get(entry) ?? at) as [Vec, Vec]
    face({ kind: 'plane' }, [nth(behind, i), a, tip, b], times(nth(normals, i), -inwards))
  })
  if (slanted) face({ kind: 'plane' }, feet, sub(times(add(add(nth(feet, 0), nth(feet, 1)), nth(feet, 2)), 1 / 3), at))
  else {
    // A triangle on the ball, in as many rows as the arcs have pieces.
    const [a, b, c] = feet as [Vec, Vec, Vec]
    const surface: Surface = { kind: 'sphere', origin: middle, radius: size }
    const between = (p: Vec, q: Vec): Vec[] => {
      for (const arc of arcs.values()) {
        const [first, last] = [nth(arc, 0), nth(arc, arc.length - 1)]
        if (gap(first, p) < NEAR && gap(last, q) < NEAR) return arc
        if (gap(first, q) < NEAR && gap(last, p) < NEAR) return arc.toReversed()
      }
      throw new Refused('corner-too-hard')
    }
    const [ab, ac, bc] = [between(a, b), between(a, c), between(b, c)]
    const rows = Array.from({ length: pieces + 1 }, (_, row) =>
      Array.from({ length: row + 1 }, (_, column) => {
        if (column === 0) return nth(ab, row)
        if (column === row) return nth(ac, row)
        if (row === pieces) return nth(bc, column)
        const blend = add(add(times(sub(a, middle), pieces - row), times(sub(b, middle), row - column)), times(sub(c, middle), column))
        return along(middle, unit(blend), size)
      })
    )
    const patch = (p: Vec, q: Vec, r: Vec): void => face(surface, [p, q, r], sub(middle, p))
    for (let row = 0; row < pieces; row++) {
      for (let column = 0; column <= row; column++) {
        const [here, below] = [nth(rows, row), nth(rows, row + 1)]
        patch(nth(here, column), nth(below, column), nth(below, column + 1))
        if (column < row) patch(nth(here, column), nth(below, column + 1), nth(here, column + 1))
      }
    }
  }
  return { tool: builder.build(), planes }
}
