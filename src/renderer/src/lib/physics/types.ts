import type { LinkKind, Motion, PathKey, TimelineEvent } from '@shared/physics'
import type { Vec3 } from '@shared/scene'

/** x, y, z, w */
export type Turn = [number, number, number, number]

/**
 * What the calculation gets: plain numbers in millimetres, grams, seconds and radians. In these
 * units a newton is a million, see `NEWTON`.
 */
export const NEWTON = 1e6

export type PlanShape =
  | { type: 'box'; half: Vec3 }
  | { type: 'ball'; radius: number }
  | { type: 'cylinder' | 'cone' | 'capsule'; half: number; radius: number }
  | { type: 'hull'; points: Float32Array }
  /** Exact, but only for things that never move by themselves. */
  | { type: 'mesh'; points: Float32Array; corners: Uint32Array }

export interface PlanPart {
  shape: PlanShape
  position: Vec3
  turn: Turn
  /** Grams. */
  mass: number
}

export interface PlanBody {
  id: string
  name: string
  motion: Motion
  position: Vec3
  turn: Turn
  parts: PlanPart[]
  friction: number
  bounce: number
  /** Millimetres and radians per second. */
  velocity: Vec3
  spin: Vec3
  path: PathKey[]
  /** What the air pushes against, seen along each of its own axes, in mm², already times the drag coefficient. */
  drag: Vec3
}

export interface PlanLink {
  id: string
  kind: Exclude<LinkKind, 'gear'>
  /** Places in the list of bodies, -1 for the world. */
  a: number
  b: number
  /** At the start, in the scene. */
  at: Vec3
  axis: Vec3
  from: Vec3
  /** Radians or millimetres. */
  limits: [number, number] | null
  /** Radians or millimetres per second, and g·mm²/s² or g·mm/s². */
  motor: { speed: number; force: number } | null
  spring: { length: number; stiffness: number; damping: number }
}

export interface PlanGear {
  id: string
  a: number
  b: number
  axisA: Vec3
  axisB: Vec3
  ratio: number
}

export interface Plan {
  bodies: PlanBody[]
  links: PlanLink[]
  gears: PlanGear[]
  events: TimelineEvent[]
  /** mm/s² */
  gravity: number
  ground: { friction: number } | null
  air: boolean
  seconds: number
  /** Steps per second. */
  rate: number
  /** Typical size of an object in millimetres. The solver's tolerances follow from it. */
  unit: number
}

/** Things to know about a set-up, such as a link without an object. */
export interface Note {
  id: string
  text: string
}

/** Pictures per second in a recording. */
export const FRAME_RATE = 60
/** position 3, turn 4, velocity 3, spin 3, energy of motion, energy of height */
export const VALUES = 15

export interface Impact {
  at: number
  /** Places in the list of bodies, -1 for the ground. */
  a: number
  b: number
  point: Vec3
  /** How fast they came together, in mm/s. */
  speed: number
}

export interface Chunk {
  /** Number of the first frame in here. */
  from: number
  count: number
  frames: Float32Array<ArrayBuffer>
  impacts: Impact[]
}

export interface Summary {
  /** Bodies that were inside each other at the start. */
  overlaps: [number, number][]
  /** Set when the run had to stop early. */
  problem: string | null
}

export interface Comparison {
  /** The largest distance between this run and one with steps four times as small, in mm. */
  most: number
  body: number
  at: number
  /** From when on they differ by more than `tolerance`, or null when they never do. */
  apartFrom: number | null
  tolerance: number
}

export type ToWorker = { type: 'run'; job: number; plan: Plan } | { type: 'compare'; job: number; plan: Plan }
export type FromWorker =
  | { type: 'chunk'; job: number; chunk: Chunk }
  | { type: 'done'; job: number; summary: Summary }
  | { type: 'compared'; job: number; comparison: Comparison }
  | { type: 'failed'; job: number; message: string }
