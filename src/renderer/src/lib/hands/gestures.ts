import { TYPICAL_HAND, type HandCalibration } from '@shared/hands'
import { shapeOf, wrap, type Shape } from './shape'
import type { HandReading, PairReading, Point, Pose, Reading, Side, TrackedHand } from './types'

/** A state is left later than it is entered, so it doesn't flicker at the edge. */
const PINCH_SLACK = 0.18
const FINGER_SLACK = 0.06
/** Turning is judged over this long. */
const TURN_WINDOW_MS = 300
/** A hand may be missed for this long without ending what it was doing. */
const GRACE_MS = 200

interface Memory {
  seen: number
  pose: Pose | null
  /** The pose the hand seems to change to, and since when. */
  next: Pose | null
  since: number
  extended: boolean[]
  rolls: { at: number; roll: number }[]
}

interface Hold {
  distance: number
  angle: number
}

interface Tuning {
  sensitivity: number
  calibration: HandCalibration | null
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

/** Between thumb and index finger, where something held in a pinch would be. */
function grip({ points }: TrackedHand, aspect: number): { x: number; y: number } {
  const [thumb, index] = [points[4], points[8]] as [Point | undefined, Point | undefined]
  return { x: (((thumb?.x ?? 0) + (index?.x ?? 0)) / 2) * aspect, y: ((thumb?.y ?? 0) + (index?.y ?? 0)) / 2 }
}

/** Reads gestures from joints with plain rules. It keeps what it needs to steady them over time. */
export function createGestureReader(): (hands: TrackedHand[], at: number, aspect: number, tuning: Tuning) => Reading {
  const memory = new Map<Side, Memory>()
  let hold: Hold | null = null

  function poseOf(shape: Shape, pinch: number, known: Memory, hand: HandCalibration, sensitivity: number): Pose | null {
    known.extended = shape.fingers.map((straight, finger) => {
      const middle = ((hand.straight[finger] ?? 1) + (hand.curled[finger] ?? 0)) / 2
      return straight > middle + (known.extended[finger] ? -FINGER_SLACK : FINGER_SLACK)
    })
    const [index, ...others] = known.extended
    // In a fist thumb and index finger are close too, but the index finger is rolled in.
    const isFist = (shape.fingers[0] ?? 0) < (hand.curled[0] ?? 0) + 0.12
    const closed = 0.92 - sensitivity * 0.24 - (known.pose === 'pinch' ? PINCH_SLACK : 0)
    if (pinch > closed && !isFist) return 'pinch'
    if (index && others.every((extended) => !extended)) return 'point'
    if (index && others.every(Boolean) && shape.thumb > 0.78) return 'palm'
    return null
  }

  function turningOf(known: Memory, roll: number, at: number, sensitivity: number): -1 | 0 | 1 {
    known.rolls = [...known.rolls.filter((entry) => at - entry.at <= TURN_WINDOW_MS), { at, roll }]
    const [first] = known.rolls
    const change = first ? wrap(roll - first.roll) : 0
    if (Math.abs(change) < 30 - sensitivity * 22) return 0
    return change > 0 ? 1 : -1
  }

  function read(tracked: TrackedHand, at: number, { sensitivity, calibration }: Tuning): HandReading {
    const { side } = tracked
    const hand = calibration ?? TYPICAL_HAND
    const shape = shapeOf(tracked)
    let known = memory.get(side)
    if (!known || at - known.seen > GRACE_MS) {
      known = { seen: at, pose: null, next: null, since: at, extended: [], rolls: [] }
      memory.set(side, known)
    }
    known.seen = at

    const pinch = clamp((hand.pinchOpen - shape.gap) / (hand.pinchOpen - hand.pinchClosed))
    const pose = poseOf(shape, pinch, known, hand, sensitivity)
    if (pose !== known.next) {
      known.next = pose
      known.since = at
    }
    // A pose counts once it lasted a moment, because fingers pass through others on the way.
    if (at - known.since >= 160 - sensitivity * 120) known.pose = pose

    const roll = wrap(shape.roll - (side === 'right' ? hand.roll : -hand.roll))
    return {
      side,
      pose: known.pose,
      pinch,
      direction: known.pose === 'point' ? shape.pointsTo : null,
      roll,
      turning: turningOf(known, roll, at, sensitivity)
    }
  }

  function pairOf(hands: TrackedHand[], readings: HandReading[], aspect: number): PairReading | null {
    const left = hands.find(({ side }) => side === 'left')
    const right = hands.find(({ side }) => side === 'right')
    const both = (pose: Pose): boolean => readings.length === 2 && readings.every((reading) => reading.pose === pose)
    if (!left || !right || !both('pinch')) {
      // Kept while a hand is missed for a moment.
      if (readings.length === 2 || readings.every(({ pose }) => pose !== 'pinch')) hold = null
      return both('palm') ? { kind: 'palms' } : null
    }
    const a = grip(left, aspect)
    const b = grip(right, aspect)
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    // From the user's left hand to the right one. The picture shows the user from the front.
    const angle = (Math.atan2(b.y - a.y, a.x - b.x) * 180) / Math.PI
    hold ??= { distance: Math.max(distance, 0.02), angle }
    return { kind: 'hold', scale: distance / hold.distance, angle: wrap(angle - hold.angle) }
  }

  return (hands, at, aspect, tuning) => {
    const readings = hands.map((hand) => read(hand, at, tuning))
    readings.sort((a, b) => a.side.localeCompare(b.side))
    return { hands: readings, pair: pairOf(hands, readings, aspect) }
  }
}
