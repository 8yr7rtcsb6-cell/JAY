import type { Point, Side, TrackedHand } from './types'

/** A hand that was gone this long starts afresh, instead of gliding over from where it was. */
const FORGET_MS = 250
/** Lets quick movements through, so smoothing hardly adds delay to them. */
const SPEED_GAIN = 40
const SPEED_CUTOFF = 1

interface Memory {
  at: number
  values: number[]
  speeds: number[]
}

/** Share of the new value for a low-pass filter with this cutoff in hertz. */
function share(cutoff: number, seconds: number): number {
  const lag = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + lag / seconds)
}

const flatten = (points: Point[]): number[] => points.flatMap(({ x, y, z }) => [x, y, z])
const unflatten = (values: number[]): Point[] =>
  Array.from({ length: values.length / 3 }, (_, index) => ({
    x: values[index * 3] ?? 0,
    y: values[index * 3 + 1] ?? 0,
    z: values[index * 3 + 2] ?? 0
  }))

/**
 * One-euro filter (Casiez et al., 2012): strong while a hand is nearly still, which is when people
 * notice trembling, and weak while it moves, which is when they notice delay.
 */
export function createSmoother(): (hands: TrackedHand[], at: number, amount: number) => TrackedHand[] {
  const memory = new Map<Side, Memory>()
  return (hands, at, amount) => {
    if (amount <= 0) {
      memory.clear()
      return hands
    }
    const cutoff = 8 * (0.4 / 8) ** amount
    return hands.map((hand) => {
      const next = flatten([...hand.points, ...hand.world])
      const last = memory.get(hand.side)
      const seconds = last ? (at - last.at) / 1000 : 0
      if (!last || seconds <= 0 || at - last.at > FORGET_MS) {
        memory.set(hand.side, { at, values: next, speeds: next.map(() => 0) })
        return hand
      }
      const steady = share(SPEED_CUTOFF, seconds)
      const speeds = next.map((value, index) => {
        const speed = (value - (last.values[index] ?? value)) / seconds
        const before = last.speeds[index] ?? 0
        return before + steady * (speed - before)
      })
      const values = next.map((value, index) => {
        const before = last.values[index] ?? value
        return before + share(cutoff + SPEED_GAIN * Math.abs(speeds[index] ?? 0), seconds) * (value - before)
      })
      memory.set(hand.side, { at, values, speeds })
      const points = unflatten(values)
      return { side: hand.side, points: points.slice(0, hand.points.length), world: points.slice(hand.points.length) }
    })
  }
}
