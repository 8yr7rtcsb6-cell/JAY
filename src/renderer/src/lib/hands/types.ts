export type Side = 'left' | 'right'

export interface Point {
  x: number
  y: number
  z: number
}

/** One hand in one camera picture, with MediaPipe's 21 joints. The picture is not mirrored. */
export interface TrackedHand {
  side: Side
  /** Position in the picture, 0 to 1. */
  points: Point[]
  /** Shape of the hand in metres: x to the right of the picture, y down, z away from the camera. */
  world: Point[]
}

export type Pose = 'pinch' | 'point' | 'palm'
/** As the user sees it, so left is the user's left. */
export type Direction = 'up' | 'down' | 'left' | 'right' | 'camera'

export interface HandReading {
  side: Side
  pose: Pose | null
  /** How closed the pinch is, 0 to 1. */
  pinch: number
  /** Set while pointing. */
  direction: Direction | null
  /** Rotation of the wrist in degrees, clockwise as seen along the user's arm. */
  roll: number
  /** 1 while turning clockwise, -1 while turning the other way. */
  turning: -1 | 0 | 1
}

export type PairReading =
  | { kind: 'palms' }
  /** Both hands pinch, as if they held something between them. */
  | { kind: 'hold'; scale: number; angle: number }

export interface Reading {
  hands: HandReading[]
  pair: PairReading | null
}

export interface Confidence {
  detection: number
  tracking: number
}

export type ToWorker =
  | { type: 'start'; loader: string; wasm: string; model: string; confidence: Confidence; card: boolean }
  | { type: 'confidence'; confidence: Confidence }
  | { type: 'frame'; frame: ImageBitmap; at: number }

export type FromWorker =
  | { type: 'ready' }
  | { type: 'hands'; hands: TrackedHand[]; at: number }
  | { type: 'error'; message: string }
