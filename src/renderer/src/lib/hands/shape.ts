import type { Direction, Point, Side, TrackedHand } from './types'

/** Joints from the knuckle to the tip: index, middle, ring and little finger. */
const FINGERS = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20]
] as const
const THUMB = [1, 2, 3, 4] as const

export interface Shape {
  /** Gap between the tips of thumb and index finger, in palm lengths. */
  gap: number
  thumb: number
  /** How straight each finger is, 0 to 1. */
  fingers: number[]
  roll: number
  pointsTo: Direction
}

const ORIGIN: Point = { x: 0, y: 0, z: 0 }
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a: Point, b: Point): Point => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x
})
const length = (a: Point): number => Math.hypot(a.x, a.y, a.z)
const unit = (a: Point): Point => {
  const size = length(a) || 1
  return { x: a.x / size, y: a.y / size, z: a.z / size }
}

/** Degrees between -180 and 180. */
export const wrap = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180

/**
 * Turning of the wrist, whichever way the hand points. The hand's direction is taken out first by
 * swinging it back upright the shortest way. What is left is the turn around the arm: 0 is a raised
 * hand with its palm to the camera. Only a hand that hangs straight down has no answer.
 */
export function rollOf(world: Point[], side: Side): number {
  const [wrist = ORIGIN, index = ORIGIN, middle = ORIGIN, little = ORIGIN] = [0, 5, 9, 17].map((id) => world[id])
  const along = unit(minus(middle, wrist))
  const back = cross(minus(index, wrist), minus(little, wrist))
  const facing = unit(side === 'right' ? back : minus(ORIGIN, back))
  // Shortest swing from `along` to straight up, applied to the way the palm faces.
  const up: Point = { x: 0, y: -1, z: 0 }
  const axis = cross(along, up)
  const cosine = dot(along, up)
  const scale = dot(axis, facing) / Math.max(1 + cosine, 1e-6)
  const turned = cross(axis, facing)
  const upright: Point = {
    x: facing.x * cosine + turned.x + axis.x * scale,
    y: facing.y * cosine + turned.y + axis.y * scale,
    z: facing.z * cosine + turned.z + axis.z * scale
  }
  return (Math.atan2(upright.x, -upright.z) * 180) / Math.PI
}

function directionOf(from: Point, to: Point): Direction {
  const way = unit(minus(to, from))
  if (way.z < -0.75) return 'camera'
  if (Math.abs(way.y) > Math.abs(way.x)) return way.y < 0 ? 'up' : 'down'
  return way.x > 0 ? 'left' : 'right'
}

export function shapeOf({ side, world }: TrackedHand): Shape {
  const at = (id: number): Point => world[id] ?? ORIGIN
  const distance = (a: number, b: number): number => length(minus(at(a), at(b)))
  const palm = distance(0, 9) || 1
  const straightness = ([a, b, c, d]: readonly [number, number, number, number]): number =>
    distance(a, d) / (distance(a, b) + distance(b, c) + distance(c, d) || 1)
  return {
    gap: distance(4, 8) / palm,
    thumb: straightness(THUMB),
    fingers: FINGERS.map(straightness),
    roll: rollOf(world, side),
    pointsTo: directionOf(at(5), at(8))
  }
}
