import type { Point, Profile } from '@shared/cad'

/** Drawing an outline by hand: plain functions, without React. */

export const STEPS = [0.1, 0.5, 1, 5, 10] as const
const tidy = (value: number): number => Math.round(value * 1e4) / 1e4
export const far = ([ax, ay]: Point, [bx, by]: Point): number => Math.hypot(bx - ax, by - ay)

/** Onto the grid, or in line with a corner that is there already. `room` is how near that has to be. */
export function snap([x, y]: Point, step: number, corners: readonly Point[], room: number): { at: Point; guides: [Point | null, Point | null] } {
  const near = (axis: 0 | 1, value: number): Point | null =>
    corners.reduce<Point | null>((best, corner) => {
      const off = Math.abs(corner[axis] - value)
      return off <= room && (!best || off < Math.abs(best[axis] - value)) ? corner : best
    }, null)
  const guides: [Point | null, Point | null] = [near(0, x), near(1, y)]
  const onto = (value: number): number => tidy(Math.round(value / step) * step)
  return { at: [guides[0]?.[0] ?? onto(x), guides[1]?.[1] ?? onto(y)], guides }
}

/** Every outline as corners, so that it can be changed by hand. Circles and slots become many short sides. */
export function cornersOf(profile: Profile): Point[] {
  const [x, y] = profile.at ?? [0, 0]
  const round = (radius: number, count: number, from = 0, share = 1, middle: Point = [0, 0]): Point[] =>
    Array.from({ length: count }, (_, i) => {
      const angle = from + (i / count) * share * 2 * Math.PI
      return [middle[0] + radius * Math.cos(angle), middle[1] + radius * Math.sin(angle)]
    })
  const plain = (): Point[] => {
    switch (profile.kind) {
      case 'path':
        return profile.points
      case 'rectangle': {
        const [a, b] = [profile.width / 2, profile.height / 2]
        return [[-a, -b], [a, -b], [a, b], [-a, b]]
      }
      case 'circle':
        return round(profile.diameter / 2, 48)
      case 'polygon':
        return round(profile.across / 2 / Math.cos(Math.PI / profile.sides), profile.sides)
      case 'slot': {
        const [radius, side] = [profile.height / 2, (profile.width - profile.height) / 2]
        return [...round(radius, 24, -Math.PI / 2, 0.5, [side, 0]), [side, radius], ...round(radius, 24, Math.PI / 2, 0.5, [-side, 0]), [-side, -radius]]
      }
    }
  }
  return plain().map(([u, v]) => [tidy(u + x), tidy(v + y)])
}

/** From one corner to the opposite one. Null while it has no area. */
export function rectangleFrom([ax, ay]: Point, [bx, by]: Point): Profile | null {
  const [width, height] = [tidy(Math.abs(bx - ax)), tidy(Math.abs(by - ay))]
  return width > 0 && height > 0 ? { kind: 'rectangle', width, height, at: [tidy((ax + bx) / 2), tidy((ay + by) / 2)] } : null
}
/** From the middle outwards. */
export function circleFrom(middle: Point, edge: Point): Profile | null {
  const diameter = tidy(2 * far(middle, edge))
  return diameter > 0 ? { kind: 'circle', diameter, at: middle } : null
}

const side = ([ax, ay]: Point, [bx, by]: Point, [px, py]: Point): number => Math.sign((bx - ax) * (py - ay) - (by - ay) * (px - ax))
/** Whether sides of an outline run into each other, which no body can be made of. */
export function crossesItself(points: readonly Point[]): boolean {
  const sides = points.map((point, i): [Point, Point] => [point, points[(i + 1) % points.length] ?? point])
  const between = (a: Point, b: Point, p: Point): boolean =>
    side(a, b, p) === 0 && Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
  return sides.some(([a, b], i) =>
    sides.some(([c, d], j) => {
      if (j <= i) return false
      const next = j === i + 1 || (i === 0 && j === sides.length - 1)
      if (next) {
        // Neighbours share a corner, and may not run back over each other.
        const [corner, before, after] = j === i + 1 ? [b, a, d] : [a, b, c]
        return far(before, corner) === 0 || between(corner, before, after) || between(corner, after, before)
      }
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
      return between(a, b, c) || between(a, b, d) || between(c, d, a) || between(c, d, b)
    })
  )
}

/** What is wrong with the corners so far, in words. */
export function troubleWith(points: readonly Point[], closed: boolean): string | null {
  if (!closed) return points.length < 3 ? null : 'Click the first corner to close the outline.'
  if (points.length < 3) return 'An outline needs at least three corners.'
  return crossesItself(points) ? 'This outline crosses itself.' : null
}

export interface Look {
  /** What is in the middle of the picture, and how many millimetres it is wide. */
  middle: Point
  wide: number
}
/** Shows all of it with some room around. */
export function lookAt(points: readonly Point[], shape: number): Look {
  if (points.length === 0) return { middle: [0, 0], wide: 120 }
  const range = (axis: 0 | 1): [number, number] => points.reduce<[number, number]>(([low, high], p) => [Math.min(low, p[axis]), Math.max(high, p[axis])], [Infinity, -Infinity])
  const [[left, right], [low, high]] = [range(0), range(1)]
  return { middle: [(left + right) / 2, (low + high) / 2], wide: Math.max(10, (right - left) * 1.5, (high - low) * 1.5 * shape) }
}
/** Lines that are neither crowded nor lost: 1, 2, 5, 10, 20 and so on. */
export function gridFor(wide: number): number {
  const rough = wide / 24
  const power = 10 ** Math.floor(Math.log10(rough))
  return power * (rough / power <= 1 ? 1 : rough / power <= 2 ? 2 : rough / power <= 5 ? 5 : 10)
}
