import type { HandReading, Point, Pose, Side, TrackedHand } from './types'

export interface Spot {
  x: number
  y: number
}

/** One hand as the 3D workspace needs it. Places are pixels on the stage. */
export interface HandCursor {
  side: Side
  pose: Pose | null
  /** How closed the pinch is, 0 to 1. */
  pinch: number
  /** The fingertip while pointing, otherwise between thumb and index finger. */
  tip: Spot
  /** The middle knuckle. It stays put while the wrist turns, and the fingertips don't. */
  anchor: Spot
  roll: number
  /** Pixels per real metre at the hand. Grows as the hand comes closer to the camera. */
  closeness: number
}

const NOWHERE: Point = { x: 0, y: 0, z: 0 }
/** Long bones of the palm, in directions that never all point at the camera. */
const MEASURED = [[0, 5], [0, 9], [0, 17], [5, 17]] as const

export function cursorsOf(
  hands: TrackedHand[],
  readings: HandReading[],
  place: (point: Point) => [number, number]
): HandCursor[] {
  return hands.flatMap(({ side, points, world }) => {
    const reading = readings.find((entry) => entry.side === side)
    if (!reading) return []
    const spot = (id: number): Spot => {
      const [x, y] = place(points[id] ?? NOWHERE)
      return { x, y }
    }
    const [thumb, index] = [spot(4), spot(8)]
    let seen = 0
    let real = 0
    for (const [from, to] of MEASURED) {
      const [a, b] = [spot(from), spot(to)]
      const [c, d] = [world[from] ?? NOWHERE, world[to] ?? NOWHERE]
      seen += Math.hypot(a.x - b.x, a.y - b.y)
      real += Math.hypot(c.x - d.x, c.y - d.y)
    }
    const { pose, pinch, roll } = reading
    return {
      side,
      pose,
      pinch,
      roll,
      tip: pose === 'point' ? index : { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 },
      anchor: spot(9),
      closeness: seen / Math.max(real, 0.01)
    }
  })
}
