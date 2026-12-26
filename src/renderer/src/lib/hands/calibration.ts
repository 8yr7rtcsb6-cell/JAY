import type { HandCalibration } from '@shared/hands'
import { wrap, type Shape } from './shape'
import type { Side } from './types'

export const CALIBRATION_STEPS = ['palm', 'pinch', 'fist'] as const
export type CalibrationStep = (typeof CALIBRATION_STEPS)[number]

/** Long enough to average out trembling, and short enough to hold comfortably. */
const HOLD_MS = 1000
/** On a slow computer a second may hold only a few pictures. */
const FEWEST_SAMPLES = 5
/** The model misses a picture now and then. That doesn't start the step over. */
const GRACE_MS = 250
/** A hand that turns further than this isn't held still, and its angle would be off. */
const STILL_DEGREES = 10

export interface CalibrationState {
  step: CalibrationStep
  /** How much of this step is done, 0 to 1. */
  progress: number
  result: HandCalibration | null
}

const average = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / (values.length || 1)

function fingersOf(shapes: Shape[]): number[] {
  return [0, 1, 2, 3].map((finger) => average(shapes.map(({ fingers }) => fingers[finger] ?? 0)))
}

/**
 * Takes the user through three poses. A step only counts pictures that show clearly the right pose,
 * and starts over when the hand leaves it, so nobody ends up with a calibration that makes no sense.
 */
export function createCalibration(): (shape: Shape | null, side: Side, at: number) => CalibrationState {
  const kept: Record<CalibrationStep, Shape[]> = { palm: [], pinch: [], fist: [] }
  let step: CalibrationStep = 'palm'
  let hand: Side | null = null
  let began = 0
  let lastFit = -Infinity

  function fits({ gap, fingers, roll }: Shape): boolean {
    const straight = average(fingers)
    if (step === 'palm') return fingers.every((finger) => finger > 0.82) && gap > 0.35 && Math.abs(roll) < 50
    const open = average(kept.palm.map((shape) => shape.gap))
    if (step === 'pinch') return gap < open * 0.55 && (fingers[0] ?? 0) > 0.5
    return straight < average(fingersOf(kept.palm)) - 0.25
  }

  return (shape, side, at) => {
    const samples = kept[step]
    // Everything is measured on one hand, the one that started.
    if (at - lastFit > GRACE_MS) samples.length = 0
    const [first] = samples
    if (shape && first && Math.abs(wrap(shape.roll - first.roll)) > STILL_DEGREES) samples.length = 0
    if (shape && (!hand || side === hand) && fits(shape)) {
      if (samples.length === 0) began = at
      hand = side
      lastFit = at
      samples.push(shape)
    }
    const progress = samples.length > 0 ? Math.min((lastFit - began) / HOLD_MS, 1) : 0
    if (progress < 1 || samples.length < FEWEST_SAMPLES) return { step, progress, result: null }
    const next = CALIBRATION_STEPS[CALIBRATION_STEPS.indexOf(step) + 1]
    if (next) {
      step = next
      lastFit = -Infinity
      return { step, progress: 0, result: null }
    }
    // Averaged as directions, because 179° and -179° are neighbours.
    const angles = kept.palm.map(({ roll }) => (roll * Math.PI) / 180)
    const roll = (Math.atan2(average(angles.map(Math.sin)), average(angles.map(Math.cos))) * 180) / Math.PI
    return {
      step,
      progress: 1,
      result: {
        pinchOpen: average(kept.palm.map(({ gap }) => gap)),
        pinchClosed: average(kept.pinch.map(({ gap }) => gap)),
        straight: fingersOf(kept.palm),
        curled: fingersOf(kept.fist),
        roll: hand === 'left' ? -roll : roll
      }
    }
  }
}
