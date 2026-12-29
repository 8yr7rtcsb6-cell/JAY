import type { Facet, Solid } from './solid'
import { trianglesOf } from './solid'
import { isCurved, type Surface } from './surface'
import { add, along, cross, dot, nth, size, sub, times, unit, vec, type Vec } from './vec'

/**
 * Exact sizes. A facet is flat, but its surface isn't, so what lies between the two is added: the place on the
 * facet is seen from the axis (or the middle), and everything on that ray counts up to the true surface.
 */

/** Weights that integrate a triangle to the fifth order. */
const SPOTS: readonly (readonly [number, number, number])[] = (() => {
  const [a, b] = [(6 - Math.sqrt(15)) / 21, (6 + Math.sqrt(15)) / 21]
  const [wa, wb] = [(155 - Math.sqrt(15)) / 1200, (155 + Math.sqrt(15)) / 1200]
  return [[1 / 3, 1 / 3, 9 / 40], [a, a, wa], [1 - 2 * a, a, wa], [a, 1 - 2 * a, wa], [b, b, wb], [1 - 2 * b, b, wb], [b, 1 - 2 * b, wb]]
})()
/** The same, but packed towards the first corner. Near the tip of a cone nothing else is exact. */
const TIP_SPOTS: readonly (readonly [number, number, number])[] = (() => {
  const line = [[0.5 - Math.sqrt(0.15), 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(0.15), 5 / 18]] as const
  return line.flatMap(([r, wr]) => line.map(([q, wq]) => [r * (1 - q), r * q, 2 * r * wr * wq] as const))
})()

/** For one place on a facet: how much true area and extra volume belong to a flat square millimetre. */
function stretch(surface: Surface, p: Vec, n: Vec): { area: number; volume: number } {
  switch (surface.kind) {
    case 'plane':
    case 'other':
      return { area: 1, volume: 0 }
    case 'cylinder':
    case 'cone': {
      const way = sub(p, surface.origin)
      const up = dot(way, surface.axis)
      const across = along(way, surface.axis, -up)
      const far = Math.max(size(across), 1e-12)
      const facing = dot(across, n) / far
      const radius = surface.kind === 'cylinder' ? surface.radius : Math.abs(up * surface.slope)
      const steep = surface.kind === 'cylinder' ? 1 : Math.hypot(1, surface.slope)
      return { area: Math.abs(facing) * (radius / far) * steep, volume: (facing * (radius * radius - far * far)) / (2 * far) }
    }
    case 'sphere': {
      const way = sub(p, surface.origin)
      const far = Math.max(size(way), 1e-12)
      const facing = dot(way, n) / far
      return { area: (Math.abs(facing) * surface.radius ** 2) / (far * far), volume: (facing * (surface.radius ** 3 - far ** 3)) / (3 * far * far) }
    }
    case 'torus': {
      const way = sub(p, surface.origin)
      const across = unit(along(way, surface.axis, -dot(way, surface.axis)))
      const spoke = sub(p, along(surface.origin, across, surface.radius))
      const far = Math.max(size(spoke), 1e-12)
      const facing = dot(spoke, n) / far
      const lean = dot(spoke, across) / far
      const [R, r] = [surface.radius, surface.minor]
      const ring = far * Math.max(R + far * lean, 1e-12)
      const upTo = (t: number): number => (R * t * t) / 2 + (lean * t ** 3) / 3
      return { area: (Math.abs(facing) * r * (R + r * lean)) / ring, volume: (facing * (upTo(r) - upTo(far))) / ring }
    }
  }
}

export interface Amount {
  area: number
  volume: number
  /** The middle of the area and of the volume, each still multiplied by it. */
  areaMiddle: Vec
  volumeMiddle: Vec
}

/** Triangles that add up to the facet. Seen from a cone's tip some count as negative, and the tip is always first. */
function piecesOf(solid: Solid, facet: Facet, tip: Vec | null): [Vec, Vec, Vec][] {
  const place = (id: number): Vec => nth(solid.points, id)
  if (!tip) return trianglesOf(solid, facet).map(([a, b, c]) => [place(a), place(b), place(c)])
  return facet.loops.flatMap((loop) => loop.map((id, i): [Vec, Vec, Vec] => [tip, place(id), place(nth(loop, (i + 1) % loop.length))]))
}

/** What one facet adds to a body. Volumes are counted from `from`, which should be near the body. */
export function amountOf(solid: Solid, facet: Facet, from: Vec): Amount {
  let [area, volume] = [0, 0]
  let [areaMiddle, volumeMiddle] = [vec(0, 0, 0), vec(0, 0, 0)]
  const height = facet.level - dot(facet.normal, from)
  if (!isCurved(facet.surface)) {
    // Triangles that lie outside count as negative ones, so this works for any outline.
    for (const loop of facet.loops) {
      const a = nth(solid.points, nth(loop, 0))
      for (let i = 1; i + 1 < loop.length; i++) {
        const [b, c] = [nth(solid.points, nth(loop, i)), nth(solid.points, nth(loop, i + 1))]
        const flat = dot(cross(sub(b, a), sub(c, a)), facet.normal) / 2
        area += flat
        areaMiddle = along(areaMiddle, times(add(add(a, b), c), 1 / 3), flat)
      }
    }
    volume = (area * height) / 3
    return { area, volume, areaMiddle, volumeMiddle: along(times(from, volume / 4), areaMiddle, height / 4) }
  }
  const tip = facet.surface.kind === 'cone' && Math.abs(dot(facet.normal, facet.surface.origin) - facet.level) < 1e-6 ? facet.surface.origin : null
  for (const [a, b, c] of piecesOf(solid, facet, tip)) {
    const flat = dot(cross(sub(b, a), sub(c, a)), facet.normal) / 2
    const middle = times(add(add(a, b), c), 1 / 3)
    const cone = (flat * height) / 3
    volume += cone
    volumeMiddle = along(volumeMiddle, along(times(from, 1 / 4), middle, 3 / 4), cone)
    for (const [s, t, weight] of tip ? TIP_SPOTS : SPOTS) {
      const p = add(add(times(a, 1 - s - t), times(b, s)), times(c, t))
      const more = stretch(facet.surface, p, facet.normal)
      area += flat * weight * more.area
      volume += flat * weight * more.volume
      areaMiddle = along(areaMiddle, p, flat * weight * more.area)
      volumeMiddle = along(volumeMiddle, p, flat * weight * more.volume)
    }
  }
  return { area, volume, areaMiddle, volumeMiddle }
}

export function volumeOf(solid: Solid): number {
  const from = solid.points[0] ?? vec(0, 0, 0)
  return solid.facets.reduce((sum, facet) => sum + amountOf(solid, facet, from).volume, 0)
}
