/** How one person's hand looks to the camera. Measured once, used for both hands. */
export interface HandCalibration {
  /** Gap between thumb and index finger, in palm lengths: hand open, and fingertips touching. */
  pinchOpen: number
  pinchClosed: number
  /** How straight index, middle, ring and little finger are, 0 to 1: hand open, and as a fist. */
  straight: number[]
  curled: number[]
  /** Rotation of a right hand that is held up naturally, in degrees. The left hand mirrors it. */
  roll: number
}

/** What hands may do in the 3D workspace. Pinching to grab and move is always part of it. */
export interface GestureSettings {
  /** Turning the wrist turns the object. */
  turn: boolean
  /** Two hands resize the object. */
  resize: boolean
  /** Pointing highlights an object. */
  highlight: boolean
  /** 1 turns the object somewhat further than the wrist. */
  turnSpeed: number
  /** Which hands count. */
  use: 'both' | 'left' | 'right'
  /** What an open palm does when it is held up for a second. */
  palm: PalmAction
}

export const PALM_ACTIONS = ['nothing', 'undo', 'stop'] as const
export type PalmAction = (typeof PALM_ACTIONS)[number]
export const TURN_SPEED_RANGE = { min: 0.5, max: 2 }

export interface HandSettings {
  /** Shows in Vision what the hands do. */
  enabled: boolean
  /** Lets hands move objects in the 3D workspace. */
  control: boolean
  /** Draws the joints over the camera picture. */
  skeleton: boolean
  /** 0 follows every tremble at once, 1 is calm but lags behind. */
  smoothing: number
  /** Higher reacts to smaller and shorter movements. */
  sensitivity: number
  /** How sure the model has to be that something is a hand, 0 to 1. */
  detection: number
  /** How sure it has to be to keep following a hand, 0 to 1. */
  tracking: number
  /** Runs the model on the graphics card. Much faster on many computers, but local AI models may want it for themselves. */
  card: boolean
  gestures: GestureSettings
  /** Null uses typical values. */
  calibration: HandCalibration | null
}

/** Below this the model sees hands everywhere, above it hardly any. */
export const CONFIDENCE_RANGE = { min: 0.2, max: 0.9 }

/** Typical hand, measured on pictures. */
export const TYPICAL_HAND: HandCalibration = {
  pinchOpen: 0.75,
  pinchClosed: 0.15,
  straight: [0.95, 0.96, 0.96, 0.95],
  curled: [0.45, 0.35, 0.4, 0.45],
  roll: 0
}
