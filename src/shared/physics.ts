import type { Vec3 } from './scene'

/**
 * The set-up of a physics sandbox. It belongs to a project and points to its objects by id.
 * Everything in here is a number, a choice from a list or an id. Nothing in it is ever run.
 */

/** Falls and collides, stays where it is, or follows the positions on its timeline. */
export const MOTIONS = ['free', 'still', 'path'] as const
export type Motion = (typeof MOTIONS)[number]

/** Handbook-like values, rounded. Real ones vary with the grade, the finish and what it touches. */
export const STUFFS = {
  plastic: { label: 'Plastic (PLA)', density: 1240, friction: 0.4, bounce: 0.3 },
  steel: { label: 'Steel', density: 7850, friction: 0.5, bounce: 0.5 },
  aluminium: { label: 'Aluminium', density: 2700, friction: 0.45, bounce: 0.4 },
  brass: { label: 'Brass', density: 8500, friction: 0.4, bounce: 0.45 },
  wood: { label: 'Wood', density: 650, friction: 0.45, bounce: 0.35 },
  rubber: { label: 'Rubber', density: 1150, friction: 0.9, bounce: 0.8 },
  glass: { label: 'Glass', density: 2500, friction: 0.35, bounce: 0.6 },
  ice: { label: 'Ice', density: 917, friction: 0.04, bounce: 0.2 },
  stone: { label: 'Stone', density: 2600, friction: 0.6, bounce: 0.2 }
} as const
export type StuffId = keyof typeof STUFFS
export const STUFF_IDS = Object.keys(STUFFS) as StuffId[]

/** A place on the way of an object that follows its timeline. */
export interface PathKey {
  /** Seconds. */
  at: number
  /** Millimetres from where it starts, along the axes of the scene. */
  move: Vec3
  /** Degrees from how it starts, around the fixed X, then Y, then Z axis. */
  turn: Vec3
}

export interface BodySetup {
  motion: Motion
  stuff: StuffId
  /** Grams. Null means worked out from the size and the material. */
  mass: number | null
  /** Null means that of the material. */
  friction: number | null
  bounce: number | null
  /** Millimetres per second at the start. */
  velocity: Vec3
  /** Turns per minute at the start. */
  spin: Vec3
  path: PathKey[]
}

export const LINK_KINDS = ['hinge', 'slider', 'ball', 'fixed', 'spring', 'gear'] as const
export type LinkKind = (typeof LINK_KINDS)[number]

/** Holds two objects together, or one to the world. */
export interface Link {
  id: string
  kind: LinkKind
  /** Null for the world. */
  a: string | null
  b: string
  /** Where it is, seen from `b`, so it comes along when `b` is moved. */
  at: Vec3
  /** The hinge or slide direction, seen from `b`. */
  axis: Vec3
  /** For a spring, the other end, seen from `a` or the world. */
  from: Vec3 | null
  /** Degrees for a hinge, millimetres for a slider, from where it starts. */
  limits: [number, number] | null
  /** Turns per minute and N·mm for a hinge, mm/s and N for a slider. */
  motor: { speed: number; force: number } | null
  /** Millimetres, N/mm and N·s/mm. */
  spring: { length: number; stiffness: number; damping: number }
  /** For gears: turns of `b` for each turn of `a`. Negative means the other way round. */
  ratio: number
}

export type TimelineEvent = { id: string; at: number } & (
  | { do: 'push'; what: string; force: Vec3; lasts: number }
  | { do: 'motor'; what: string; speed: number }
  /** Lets go of an object that was held, or takes a link apart. */
  | { do: 'release'; what: string }
)

export const DETAILS = {
  quick: { label: 'Quick', rate: 120 },
  normal: { label: 'Normal', rate: 240 },
  fine: { label: 'Fine', rate: 960 }
} as const
export type Detail = keyof typeof DETAILS

export interface PhysicsSettings {
  /** Metres per second squared, downwards. */
  gravity: number
  ground: boolean
  groundFriction: number
  /** Whether air slows things down. */
  air: boolean
  /** How long a run takes. */
  seconds: number
  detail: Detail
}

export interface Physics {
  settings: PhysicsSettings
  /** By object. One without an entry gets `DEFAULT_BODY`. */
  bodies: Partial<Record<string, BodySetup>>
  links: Link[]
  events: TimelineEvent[]
  /** Groups whose parts move by themselves. Any other group is one solid piece. */
  loose: string[]
}

export const GRAVITIES = [
  { id: 'earth', label: 'Earth', value: 9.81 },
  { id: 'moon', label: 'Moon', value: 1.62 },
  { id: 'mars', label: 'Mars', value: 3.72 },
  { id: 'jupiter', label: 'Jupiter', value: 24.79 },
  { id: 'none', label: 'None', value: 0 }
] as const

export const PHYSICS_LIMITS = {
  gravity: 50,
  seconds: { min: 1, max: 180 },
  bodies: 200,
  links: 200,
  events: 200,
  path: 100,
  /** Grams. */
  mass: { min: 0.001, max: 1e7 },
  speed: 50_000,
  spin: 10_000,
  force: 100_000,
  far: 100_000
} as const

export const DEFAULT_BODY: BodySetup = {
  motion: 'free',
  stuff: 'plastic',
  mass: null,
  friction: null,
  bounce: null,
  velocity: [0, 0, 0],
  spin: [0, 0, 0],
  path: []
}

export const DEFAULT_PHYSICS: Physics = {
  settings: { gravity: 9.81, ground: true, groundFriction: 0.5, air: false, seconds: 5, detail: 'normal' },
  bodies: {},
  links: [],
  events: [],
  loose: []
}

/** Says what this is wherever results leave the sandbox. */
export const EDUCATIONAL = 'Educational simulation. Not a validated engineering analysis.'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 64
const number = (value: unknown, usual: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : usual
const maybe = (value: unknown, min: number, max: number): number | null => (value === null || typeof value !== 'number' ? null : number(value, min, min, max))
const vector = (value: unknown, most: number): Vec3 => {
  const list: unknown[] = Array.isArray(value) ? value : []
  return [number(list[0], 0, -most, most), number(list[1], 0, -most, most), number(list[2], 0, -most, most)]
}
const oneOf = <T extends string>(value: unknown, list: readonly T[], usual: T): T => list.find((entry) => entry === value) ?? usual
const each = <T>(value: unknown, most: number, read: (entry: Record<string, unknown>) => T | null): T[] =>
  (Array.isArray(value) ? value : []).slice(0, most).flatMap((entry: unknown) => {
    const made = isRecord(entry) ? read(entry) : null
    return made === null ? [] : [made]
  })

const { seconds: SECONDS, mass: MASS, speed: SPEED, spin: SPIN, force: FORCE, far: FAR } = PHYSICS_LIMITS
const time = (value: unknown): number => number(value, 0, 0, SECONDS.max)

const readBody = (value: Record<string, unknown>): BodySetup => ({
  motion: oneOf(value['motion'], MOTIONS, 'free'),
  stuff: oneOf(value['stuff'], STUFF_IDS, 'plastic'),
  mass: maybe(value['mass'], MASS.min, MASS.max),
  friction: maybe(value['friction'], 0, 2),
  bounce: maybe(value['bounce'], 0, 1),
  velocity: vector(value['velocity'], SPEED),
  spin: vector(value['spin'], SPIN),
  path: each(value['path'], PHYSICS_LIMITS.path, (key) => ({ at: time(key['at']), move: vector(key['move'], FAR), turn: vector(key['turn'], FAR) })).toSorted((a, b) => a.at - b.at)
})

const readLink = (value: Record<string, unknown>): Link | null => {
  const { id, a, b } = value
  const kind = LINK_KINDS.find((entry) => entry === value['kind'])
  if (!isId(id) || !kind || !isId(b) || !(a === null || isId(a)) || a === b) return null
  const axis = vector(value['axis'], 1e6)
  const limits: unknown = value['limits']
  const motor = value['motor']
  const spring = isRecord(value['spring']) ? value['spring'] : {}
  const [low, high] = Array.isArray(limits) ? [number(limits[0], 0, -FAR, 0), number(limits[1], 0, 0, FAR)] : [0, 0]
  return {
    id,
    kind,
    a,
    b,
    at: vector(value['at'], FAR),
    axis: Math.hypot(...axis) > 1e-6 ? axis : [0, 0, 1],
    from: value['from'] == null ? null : vector(value['from'], FAR),
    limits: Array.isArray(limits) ? [low, high] : null,
    motor: isRecord(motor) ? { speed: number(motor['speed'], 0, -SPEED, SPEED), force: number(motor['force'], 1, 0, FORCE) } : null,
    spring: {
      length: number(spring['length'], 0, 0, FAR),
      stiffness: number(spring['stiffness'], 0.01, 0, 1e4),
      damping: number(spring['damping'], 0, 0, 1e3)
    },
    ratio: number(value['ratio'], -1, -100, 100) || -1
  }
}

const readEvent = (value: Record<string, unknown>): TimelineEvent | null => {
  const { id, what } = value
  if (!isId(id) || !isId(what)) return null
  const at = time(value['at'])
  switch (value['do']) {
    case 'push':
      return { id, at, do: 'push', what, force: vector(value['force'], FORCE), lasts: number(value['lasts'], 0.1, 0.01, SECONDS.max) }
    case 'motor':
      return { id, at, do: 'motor', what, speed: number(value['speed'], 0, -SPEED, SPEED) }
    case 'release':
      return { id, at, do: 'release', what }
    default:
      return null
  }
}

/** Reads a saved set-up. What it can't use becomes the usual value or is left out. */
export function restorePhysics(value: unknown): Physics | null {
  if (!isRecord(value)) return null
  const settings = isRecord(value['settings']) ? value['settings'] : {}
  const usual = DEFAULT_PHYSICS.settings
  const bodies = isRecord(value['bodies']) ? Object.entries(value['bodies']) : []
  return {
    settings: {
      gravity: number(settings['gravity'], usual.gravity, 0, PHYSICS_LIMITS.gravity),
      ground: settings['ground'] !== false,
      groundFriction: number(settings['groundFriction'], usual.groundFriction, 0, 2),
      air: settings['air'] === true,
      seconds: number(settings['seconds'], usual.seconds, SECONDS.min, SECONDS.max),
      detail: oneOf(settings['detail'], Object.keys(DETAILS) as Detail[], 'normal')
    },
    bodies: Object.fromEntries(bodies.flatMap(([id, body]) => (isId(id) && isRecord(body) ? [[id, readBody(body)]] : []))),
    links: each(value['links'], PHYSICS_LIMITS.links, readLink),
    events: each(value['events'], PHYSICS_LIMITS.events, readEvent).toSorted((a, b) => a.at - b.at),
    loose: (Array.isArray(value['loose']) ? value['loose'] : []).filter(isId)
  }
}
