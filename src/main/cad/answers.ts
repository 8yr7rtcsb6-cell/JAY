import type { CadEdge, CadFace, Clash, Cut, Measurement, Target } from '@shared/cad'
import { combine } from './boolean'
import { isCutFace, type Shown } from './design'
import { amountOf, volumeOf } from './facts'
import { closest } from './nearest'
import { lineOf, ontoBoth, outOf, skinOf, type Skin } from './skin'
import { boxOf, Refused, trianglesOf, type Solid } from './solid'
import { isCurved } from './surface'
import { add, along, boxAround, cross, dot, gap, list, mix, nth, size, sub, times, touching, unit, vec, type Vec } from './vec'

const MOST_FACES = 30_000
const MOST_TRIANGLES = 2_000_000

export interface Drawn {
  parts: object[]
  /** How many numbers of each sort are in `bytes`. */
  lengths: [number, number, number, number]
  bytes: Uint8Array<ArrayBuffer>
}

/** Everything the window needs to show bodies: triangles face by face, edges, and exact sizes. */
export function draw(shown: readonly Shown[], cut: Cut | null): Drawn {
  const points: number[] = []
  const corners: number[] = []
  const lines: number[] = []
  const normals: number[] = []
  let faceCount = 0
  const parts = shown.map(({ part, solid }) => {
    const skin = skinOf(solid)
    faceCount += skin.faces.length
    if (faceCount > MOST_FACES) throw new Refused('too-detailed')
    const start = points.length / 3
    const from = nth(solid.points, 0)
    const rims = rimsOf(skin)
    let [volume, area, volumeMiddle] = [0, 0, vec(0, 0, 0)]
    const faces = skin.faces.map(({ surface, facets }, face): CadFace => {
      const numbers = new Map<number, number>()
      const before = corners.length
      let [own, middle] = [0, vec(0, 0, 0)]
      const curved = isCurved(surface)
      for (const index of facets) {
        const facet = nth(solid.facets, index)
        const amount = amountOf(solid, facet, from)
        own += amount.area
        volume += amount.volume
        middle = add(middle, amount.areaMiddle)
        volumeMiddle = add(volumeMiddle, amount.volumeMiddle)
        for (const triangle of trianglesOf(solid, facet)) {
          for (const id of triangle) {
            // Faces don't share points, so that the light breaks at an edge and nowhere else.
            let number = numbers.get(id)
            if (number === undefined) {
              const p = nth(solid.points, id)
              const n = curved ? outOf(facet, p) : facet.normal
              number = points.length / 3 - start
              numbers.set(id, number)
              points.push(p.x, p.y, p.z)
              normals.push(n.x, n.y, n.z)
            }
            corners.push(number)
          }
        }
        if (corners.length > MOST_TRIANGLES * 3) throw new Refused('too-detailed')
      }
      for (const rim of rims.get(face) ?? []) {
        own += rim.area
        middle = along(middle, rim.at, rim.area)
      }
      area += own
      const facet = nth(solid.facets, nth(facets, 0))
      const flat = surface.kind === 'plane' && isCutFace(facet, cut)
      return {
        kind: surface.kind,
        area: own,
        middle: list(times(middle, 1 / Math.max(own, 1e-300))),
        corners: corners.length - before,
        ...(surface.kind === 'plane' ? { direction: list(facet.normal) } : {}),
        ...(surface.kind === 'cylinder' ? { radius: surface.radius, direction: list(surface.axis), center: list(surface.origin) } : {}),
        ...(surface.kind === 'cone' ? { direction: list(surface.axis), center: list(surface.origin) } : {}),
        ...(surface.kind === 'sphere' ? { radius: surface.radius, center: list(surface.origin) } : {}),
        ...(surface.kind === 'torus' ? { radius: surface.minor, direction: list(surface.axis), center: list(surface.origin) } : {}),
        ...(flat ? { cut: true as const } : {})
      }
    })
    // Straight edges end on exact places, and those of round ones lie on the true curve.
    const onEdges: Vec[] = []
    const edges = skin.edges.map((edge): CadEdge => {
      const { line, points: places } = lineOf(skin, edge)
      for (const p of places) {
        lines.push(p.x, p.y, p.z)
        onEdges.push(p)
      }
      const { length, middle } = line
      return {
        kind: line.kind,
        length,
        middle: list(middle),
        points: places.length,
        ...(line.kind === 'other' ? {} : { direction: list(line.direction) }),
        ...(line.kind === 'circle' ? { radius: line.radius, center: list(line.center) } : {})
      }
    })
    const box = boxAround([...solid.points, ...onEdges])
    return {
      id: part.id,
      points: points.length / 3 - start,
      faces,
      edges,
      volume,
      area,
      center: list(times(volumeMiddle, 1 / Math.max(volume, 1e-300))),
      min: list(box.low),
      max: list(box.high),
      solids: solidsIn(solid)
    }
  })
  const lengths = [points.length, corners.length, lines.length, normals.length] as const
  const buffer = new ArrayBuffer(lengths.reduce((sum, count) => sum + count, 0) * 4)
  let at = 0
  for (const [Kind, values] of [[Float32Array, points], [Uint32Array, corners], [Float32Array, lines], [Float32Array, normals]] as const) {
    new Kind(buffer, at, values.length).set(values)
    at += values.length * 4
  }
  return { parts, lengths: [...lengths], bytes: new Uint8Array(buffer) }
}

/** What lies between the straight sides of a flat face and its true, round outline. */
function rimsOf(skin: Skin): Map<number, { area: number; at: Vec }[]> {
  const { solid, faces, edges } = skin
  const rims = new Map<number, { area: number; at: Vec }[]>()
  for (const edge of edges) {
    const flat = edge.faces.map((face) => nth(faces, face).surface.kind === 'plane')
    if (flat[0] === flat[1]) continue
    const side = flat[0] ? 0 : 1
    const face = nth(edge.faces, side)
    const { line } = lineOf(skin, edge)
    if (line.kind === 'line') continue
    const other = nth(edge.faces, 1 - side)
    edge.beside.forEach((pair, i) => {
      const [from, to] = [nth(edge.ids, i), nth(edge.ids, (i + 1) % edge.ids.length)]
      const facet = nth(solid.facets, nth(pair, side))
      const [a, b] = [nth(solid.points, from), nth(solid.points, to)]
      const half = mix(a, b, 0.5)
      const at = line.kind === 'circle' ? along(line.center, unit(sub(half, line.center)), line.radius) : ontoBoth(facet, nth(solid.facets, nth(pair, 1 - side)), half)
      const forwards = facet.loops.some((loop) => loop.some((id, k) => id === from && loop[(k + 1) % loop.length] === to))
      const triangle = (dot(cross(sub(at, a), sub(b, a)), facet.normal) / 2) * (forwards ? 1 : -1)
      let piece = (4 / 3) * triangle
      if (line.kind === 'circle') {
        const angle = 2 * Math.asin(Math.min(1, gap(a, b) / 2 / line.radius))
        piece = Math.sign(triangle) * (line.radius ** 2 / 2) * (angle - Math.sin(angle))
      }
      rims.set(face, [...(rims.get(face) ?? []), { area: piece, at }])
      // A rounding that runs smoothly into the flat face was measured as far as the straight side, so it has this piece already.
      const beside = nth(solid.facets, nth(pair, 1 - side))
      if (Math.abs(dot(outOf(beside, a), facet.normal)) > 1 - 1e-4) rims.set(other, [...(rims.get(other) ?? []), { area: -piece, at }])
    })
  }
  return rims
}

/** How many separate bodies there are. Hollows inside don't count. */
export function shellsOf(solid: Solid): number[][] {
  const parent = solid.points.map((_, i) => i)
  const root = (id: number): number => {
    let at = id
    while (nth(parent, at) !== at) {
      parent[at] = nth(parent, nth(parent, at))
      at = nth(parent, at)
    }
    return at
  }
  for (const { loops } of solid.facets) {
    const first = root(nth(nth(loops, 0), 0))
    for (const id of loops.flat()) parent[root(id)] = first
  }
  const shells = new Map<number, number[]>()
  solid.facets.forEach(({ loops }, facet) => {
    const key = root(nth(nth(loops, 0), 0))
    const there = shells.get(key)
    if (there) there.push(facet)
    else shells.set(key, [facet])
  })
  return [...shells.values()]
}
export const shellVolume = (solid: Solid, shell: readonly number[]): number =>
  volumeOf({ points: solid.points, facets: shell.map((facet) => nth(solid.facets, facet)) })
const solidsIn = (solid: Solid): number => shellsOf(solid).filter((shell) => shellVolume(solid, shell) > 0).length

export function clashes(shown: readonly Shown[], pause: () => void): Clash[] {
  const boxes = shown.map(({ solid }) => boxOf(solid))
  const found: Clash[] = []
  shown.forEach(({ part, solid }, i) => {
    for (let j = i + 1; j < shown.length; j++) {
      const other = nth(shown, j)
      if (!touching(nth(boxes, i), nth(boxes, j))) continue
      pause()
      const volume = volumeOf(combine(solid, other.solid, 'overlap'))
      if (volume > 1e-3) found.push({ parts: [part.id, other.part.id], volume })
    }
  })
  return found
}

interface Pick {
  skin: Skin
  kind: 'face' | 'edge'
  index: number
}
function pickOf(shown: readonly Shown[], { part, kind, index }: Target): Pick {
  const solid = shown.find((entry) => entry.part.id === part)?.solid
  const skin = solid ? skinOf(solid) : null
  if (!skin || index >= (kind === 'face' ? skin.faces : skin.edges).length) throw new Refused('pick-gone')
  return { skin, kind, index }
}
/** The direction something has, and for round things a place on its axis. */
function directionOf({ skin, kind, index }: Pick): { way: Vec; center: Vec | null; flat: boolean } | null {
  if (kind === 'face') {
    const { surface, facets } = nth(skin.faces, index)
    if (surface.kind === 'plane') return { way: nth(skin.solid.facets, nth(facets, 0)).normal, center: null, flat: true }
    return surface.kind === 'cylinder' ? { way: surface.axis, center: surface.origin, flat: false } : null
  }
  const { line } = lineOf(skin, nth(skin.edges, index))
  if (line.kind === 'other') return null
  return { way: line.direction, center: line.kind === 'circle' ? line.center : null, flat: false }
}

export function measure(shown: readonly Shown[], targets: readonly [Target, Target]): Measurement {
  const [first, second] = [pickOf(shown, targets[0]), pickOf(shown, targets[1])]
  const { distance, from, to } = closest(first, second)
  const [a, b] = [directionOf(first), directionOf(second)]
  const result: Measurement = { distance, from: list(from), to: list(to) }
  if (!a || !b) return result
  const angle = (Math.atan2(size(cross(a.way, b.way)), Math.abs(dot(a.way, b.way))) * 180) / Math.PI
  // A plane is described by what sticks out of it, so against a line it is the other way round.
  result.angle = a.flat !== b.flat ? 90 - angle : angle
  if (a.center && b.center && angle < 1e-4) result.axes = size(cross(sub(b.center, a.center), a.way))
  return result
}
