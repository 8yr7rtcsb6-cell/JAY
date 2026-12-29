import { add, along, cross, dot, flipped, gap, NEAR, nth, place, size, sub, times, turn, unit, type Move, type Vec } from './vec'

/**
 * The true surface behind a facet. Facets are flat, so that cutting them stays simple and safe. Radii,
 * areas and volumes come from here instead.
 */
export type Surface =
  | { readonly kind: 'plane' }
  | { readonly kind: 'cylinder'; readonly origin: Vec; readonly axis: Vec; readonly radius: number }
  /** `origin` is the tip, and `slope` how much the radius grows for each millimetre along the axis. */
  | { readonly kind: 'cone'; readonly origin: Vec; readonly axis: Vec; readonly slope: number }
  | { readonly kind: 'sphere'; readonly origin: Vec; readonly radius: number }
  | { readonly kind: 'torus'; readonly origin: Vec; readonly axis: Vec; readonly radius: number; readonly minor: number }
  /** A freeform one from a file. Only its facets are known. */
  | { readonly kind: 'other' }

export const isCurved = ({ kind }: Surface): boolean => kind !== 'plane' && kind !== 'other'

/** The way straight out from the axis. */
const outwards = (p: Vec, origin: Vec, axis: Vec): { across: Vec; up: number } => {
  const way = sub(p, origin)
  const up = dot(way, axis)
  return { across: along(way, axis, -up), up }
}

/** How far a place is from the surface, and which way that is. Outside counts as positive. */
export function above(surface: Surface, p: Vec): { distance: number; normal: Vec } | null {
  switch (surface.kind) {
    case 'plane':
    case 'other':
      return null
    case 'cylinder': {
      const { across } = outwards(p, surface.origin, surface.axis)
      return { distance: size(across) - surface.radius, normal: unit(across) }
    }
    case 'cone': {
      const { across, up } = outwards(p, surface.origin, surface.axis)
      const steep = 1 / Math.hypot(1, surface.slope)
      const normal = times(along(unit(across), surface.axis, -surface.slope), steep)
      return { distance: (size(across) - up * surface.slope) * steep, normal }
    }
    case 'sphere': {
      const way = sub(p, surface.origin)
      return { distance: size(way) - surface.radius, normal: unit(way) }
    }
    case 'torus': {
      const { across } = outwards(p, surface.origin, surface.axis)
      const way = sub(p, along(surface.origin, unit(across), surface.radius))
      return { distance: size(way) - surface.minor, normal: unit(way) }
    }
  }
}

/** The closest place on the true surface. */
export function onto(surface: Surface, p: Vec): Vec {
  const where = above(surface, p)
  return where ? along(p, where.normal, -where.distance) : p
}

export function movedSurface(surface: Surface, move: Move): Surface {
  switch (surface.kind) {
    case 'plane':
    case 'other':
      return { ...surface }
    case 'sphere':
      return { ...surface, origin: place(move, surface.origin) }
    default:
      return { ...surface, origin: place(move, surface.origin), axis: turn(move, surface.axis) }
  }
}

/** The surface moved out by a distance, or in by a negative one. Null when nothing is left of it. */
export function grown(surface: Surface, by: number): Surface | null {
  switch (surface.kind) {
    case 'plane':
      return { kind: 'plane' }
    case 'other':
      return null
    case 'cylinder':
    case 'sphere':
      return surface.radius + by > NEAR ? { ...surface, radius: surface.radius + by } : null
    case 'cone':
      return { ...surface, origin: along(surface.origin, surface.axis, (-by * Math.hypot(1, surface.slope)) / surface.slope) }
    case 'torus':
      return surface.minor + by > NEAR ? { ...surface, minor: surface.minor + by } : null
  }
}

const close = (a: number, b: number): boolean => Math.abs(a - b) < NEAR
const parallel = (a: Vec, b: Vec): boolean => size(cross(a, b)) < 1e-7
/** Whether two round surfaces are one, so that they become one face where they meet. */
export function sameSurface(a: Surface, b: Surface): boolean {
  if (a === b) return true
  if (a.kind === 'cylinder' && b.kind === 'cylinder') {
    return close(a.radius, b.radius) && parallel(a.axis, b.axis) && size(outwards(b.origin, a.origin, a.axis).across) < NEAR
  }
  if (a.kind === 'cone' && b.kind === 'cone') {
    return gap(a.origin, b.origin) < 1e-5 && parallel(a.axis, b.axis) && Math.abs(a.slope * Math.sign(dot(a.axis, b.axis)) - b.slope) < 1e-7
  }
  if (a.kind === 'sphere' && b.kind === 'sphere') return close(a.radius, b.radius) && gap(a.origin, b.origin) < NEAR
  if (a.kind === 'torus' && b.kind === 'torus') {
    return close(a.radius, b.radius) && close(a.minor, b.minor) && gap(a.origin, b.origin) < NEAR && parallel(a.axis, b.axis)
  }
  return false
}

/** Room between a round line and the straight pieces that stand for it, in millimetres. */
export const FINE = 0.005
/** Into how many pieces a full circle goes. Eighths always have a corner, so that round things end exactly where they should. */
export function piecesFor(radius: number): number {
  const most = radius > FINE ? Math.PI / Math.acos(1 - FINE / radius) : 0
  return Math.min(360, Math.max(48, Math.ceil(most / 8) * 8))
}

/** A circle through places that lie on one. */
export function circleThrough(points: readonly Vec[]): { center: Vec; axis: Vec; radius: number } | null {
  if (points.length < 3) return null
  const a = nth(points, 0)
  const b = nth(points, Math.floor(points.length / 3))
  const c = nth(points, Math.floor((points.length * 2) / 3))
  const [u, v] = [sub(b, a), sub(c, a)]
  const w = cross(u, v)
  const flat = dot(w, w)
  if (flat < 1e-14) return null
  const center = add(a, times(add(times(cross(w, u), dot(v, v)), times(cross(v, w), dot(u, u))), 1 / (2 * flat)))
  const [radius, axis] = [gap(a, center), unit(w)]
  const fits = points.every((p) => Math.abs(gap(p, center) - radius) < 2e-5 && Math.abs(dot(sub(p, center), axis)) < 2e-5)
  return fits ? { center, axis: axis.z < -1e-9 ? flipped(axis) : axis, radius } : null
}
