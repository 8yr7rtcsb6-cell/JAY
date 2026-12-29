import { flag, isRecord, listOf, number, oneOf, readShape, Refusal, shape, text, whole, type Field, type ReadShape } from './fields'
import type { Vec3 } from './scene'

/**
 * An editable CAD design is a recipe: a list of parts, each made by a list of features. JAY's
 * CAD engine (`src/main/cad`) follows it from the start every time, so any number can still be changed
 * later. A mesh model has no recipe, only triangles.
 *
 * This file is the whole vocabulary. What isn't in here can't be asked of the engine.
 * Lengths are millimetres, angles are degrees, and Z points up as in every CAD program.
 */

export const CAD_LIMITS = {
  parts: 500,
  features: 200,
  points: 200,
  /** Of a repeated part. */
  copies: 200,
  /** Bytes of a STEP file. */
  step: 100 * 1024 * 1024
}
const LARGEST = 10_000

const length = number(0.01, LARGEST)
const place = number(-LARGEST, LARGEST)
const id: Field<string> = {
  schema: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
  read: (value, name) => {
    if (typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)) return value
    throw new Refusal(`"${name}" isn’t a valid id`)
  }
}

function several<const N extends 2 | 3>(count: N): Field<N extends 2 ? [number, number] : Vec3> {
  return {
    schema: { type: 'array', items: place.schema, minItems: count, maxItems: count },
    read: (value, name) => {
      if (!Array.isArray(value) || value.length !== count) throw new Refusal(`"${name}" has to be ${count} numbers`)
      return value.map((entry: unknown) => place.read(entry, name)) as N extends 2 ? [number, number] : Vec3
    }
  }
}
const point = several(2)
const vector = several(3)
export type Point = [number, number]

/** Flat outlines. `at` is the middle, or where a path's own origin goes. */
const PROFILES = {
  rectangle: shape({ width: length, height: length }, { corner: length, at: point }),
  circle: shape({ diameter: length }, { at: point }),
  slot: shape({ width: length, height: length }, { at: point }),
  /** `across` goes from one flat side to the other, like the size of a spanner. */
  polygon: shape({ sides: whole(3, 60), across: length }, { at: point }),
  path: shape({ points: listOf(point, CAD_LIMITS.points) }, { at: point })
}
export type ProfileKind = keyof typeof PROFILES
export const PROFILE_KINDS = Object.keys(PROFILES) as ProfileKind[]
export type Profile = { [K in ProfileKind]: { kind: K } & ReadShape<(typeof PROFILES)[K]> }[ProfileKind]

const profile: Field<Profile> = {
  schema: { type: 'object' },
  read: (value) => {
    if (!isRecord(value)) throw new Refusal('A profile has to be an object')
    const { kind, ...rest } = value
    const known = PROFILE_KINDS.find((entry) => entry === kind)
    if (!known) throw new Refusal(`"kind" has to be one of ${PROFILE_KINDS.join(', ')}`)
    const read = { kind: known, ...readShape(PROFILES[known], rest) } as Profile
    if (read.kind === 'path' && read.points.length < 3) throw new Refusal('An outline needs at least three points')
    if (read.kind === 'slot' && read.width <= read.height) throw new Refusal('A slot has to be longer than it is wide')
    if (read.kind === 'rectangle' && read.corner && read.corner > Math.min(read.width, read.height) / 2) {
      throw new Refusal('The corner radius can be at most half of the shorter side')
    }
    return read
  }
}

/** How a new body and what is there already go together. */
export const JOINS = ['add', 'cut', 'overlap'] as const
export type Join = (typeof JOINS)[number]
export const PLANES = ['top', 'front', 'right'] as const
export const AXES = ['x', 'y', 'z'] as const
export type Axis = (typeof AXES)[number]
export const SIDES = ['top', 'bottom', 'front', 'back', 'left', 'right'] as const
export type Side = (typeof SIDES)[number]
export const HEADS = ['plain', 'counterbore', 'countersink'] as const
export const EDGE_SETS = ['all', 'vertical', 'top', 'bottom', 'picked'] as const
export type EdgeSet = (typeof EDGE_SETS)[number]

export const OPENINGS = ['none', ...SIDES] as const
export const WAYS = ['line', 'circle'] as const

const mode = oneOf(JOINS)
const edges = { edges: oneOf(EDGE_SETS), size: length }
/** The middles of picked edges, seen from the part. Edges get new numbers with every change. */
const near = { near: listOf(vector, CAD_LIMITS.points) }

const FEATURES = {
  extrude: shape({ mode, plane: oneOf(PLANES), distance: length, profile }, { offset: place, both: flag }),
  /** The profile's first direction is the distance from the axis, the second goes along it. */
  revolve: shape({ mode, axis: oneOf(AXES), angle: number(0.1, 360), profile }, {}),
  /** Without a depth it goes all the way through. */
  hole: shape(
    { side: oneOf(SIDES), diameter: length, points: listOf(point, CAD_LIMITS.points) },
    { depth: length, head: oneOf(HEADS), headDiameter: length, headDepth: length }
  ),
  fillet: shape(edges, near),
  chamfer: shape(edges, near),
  /** Leaves only walls. One side can stay open. */
  hollow: shape({ thickness: length }, { open: oneOf(OPENINGS) }),
  /** Adds the mirror image, or keeps only that. */
  mirror: shape({ axis: oneOf(AXES) }, { at: place, alone: flag }),
  /** Copies of the part so far, in a row or around an axis. `at` is where that axis goes through. */
  repeat: shape({ way: oneOf(WAYS), axis: oneOf(AXES), count: whole(2, CAD_LIMITS.copies) }, { spacing: length, angle: number(0.1, 360), at: point }),
  combine: shape({ mode, part: id }, {}),
  /** A body from a STEP file. */
  body: shape({ mode, source: id, index: whole(0, CAD_LIMITS.parts - 1) }, {})
}
export type FeatureKind = keyof typeof FEATURES
export const FEATURE_KINDS = Object.keys(FEATURES) as FeatureKind[]
export type Feature = { [K in FeatureKind]: { id: string; do: K } & ReadShape<(typeof FEATURES)[K]> }[FeatureKind]
export type FeatureOf<K extends FeatureKind> = Extract<Feature, { do: K }>

export function parseFeature(value: unknown): Feature {
  if (!isRecord(value)) throw new Refusal('A feature has to be an object')
  const { id: own, do: verb, ...rest } = value
  const known = FEATURE_KINDS.find((entry) => entry === verb)
  if (!known) throw new Refusal(`"do" has to be one of ${FEATURE_KINDS.join(', ')}`)
  const feature = { id: id.read(own, 'id'), do: known, ...readShape(FEATURES[known], rest) } as Feature
  if (feature.do === 'hole' && feature.head && feature.head !== 'plain') {
    if (!feature.headDiameter || feature.headDiameter <= feature.diameter) throw new Refusal('The head has to be wider than the hole')
    if (feature.head === 'counterbore' && !feature.headDepth) throw new Refusal('A counterbore needs a depth')
  }
  if ((feature.do === 'fillet' || feature.do === 'chamfer') && feature.edges === 'picked' && !feature.near) {
    throw new Refusal('Pick at least one edge')
  }
  if (feature.do === 'repeat' && feature.way === 'line' && !feature.spacing) throw new Refusal('Copies in a row need a distance')
  return feature
}

export interface CadPart {
  id: string
  name: string
  /** CSS hex colour. */
  color: string
  /** Where the part's own origin is in the assembly. */
  position: Vec3
  /** Degrees around X, then Y, then Z. */
  rotation: Vec3
  /** Hidden parts can still be cut from, or joined with, others. */
  shown: boolean
  features: Feature[]
}

export interface CadDesign {
  id: string
  name: string
  updatedAt: number
  parts: CadPart[]
}

const partShape = shape(
  {
    id,
    name: text(80),
    color: { schema: {}, read: (value: unknown) => {
      if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return value
      throw new Refusal('That isn’t a colour')
    } } satisfies Field<string>,
    position: vector,
    rotation: vector,
    shown: flag
  },
  {}
)

function parsePart(value: unknown, readFeatures: (features: unknown[]) => Feature[]): CadPart {
  if (!isRecord(value)) throw new Refusal('A part has to be an object')
  const { features, ...rest } = value
  if (!Array.isArray(features) || features.length > CAD_LIMITS.features) throw new Refusal(`A part can have up to ${CAD_LIMITS.features} features`)
  return { ...(readShape(partShape, rest) as Omit<CadPart, 'features'>), features: readFeatures(features) }
}

function parseWith(value: unknown, readParts: (parts: unknown[]) => CadPart[]): CadDesign {
  if (!isRecord(value)) throw new Refusal('A design has to be an object')
  const { parts, updatedAt } = value
  if (!Array.isArray(parts) || parts.length > CAD_LIMITS.parts) throw new Refusal(`A design can have up to ${CAD_LIMITS.parts} parts`)
  const read = readParts(parts)
  if (new Set(read.map((part) => part.id)).size !== read.length) throw new Refusal('Two parts have the same id')
  return {
    id: id.read(value['id'], 'id'),
    name: text(80).read(value['name'], 'name'),
    updatedAt: typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : 0,
    parts: read
  }
}

/** For anything that is about to be built. One wrong value refuses all of it. */
export const parseDesign = (value: unknown): CadDesign =>
  parseWith(value, (parts) => parts.map((part) => parsePart(part, (features) => features.map(parseFeature))))

/** For a saved file. What can't be read is left out, so a damaged entry doesn't cost the whole design. */
export function restoreDesign(value: unknown): CadDesign | null {
  const attempt = <T>(read: () => T): T[] => {
    try {
      return [read()]
    } catch (error) {
      if (error instanceof Refusal) return []
      throw error
    }
  }
  const [design] = attempt(() =>
    parseWith(value, (parts) =>
      parts.flatMap((part) =>
        attempt(() => parsePart(part, (features) => features.flatMap((feature) => attempt(() => parseFeature(feature)))))
      )
    )
  )
  return design ?? null
}

/** A plane that opens the model. What lies beyond it is taken away. */
export interface Cut {
  axis: Axis
  at: number
  /** Takes away the lower side instead. */
  flip: boolean
}

export function parseCut(value: unknown): Cut {
  if (!isRecord(value)) throw new Refusal('Invalid section')
  return readShape(shape({ axis: oneOf(AXES), at: place, flip: flag }, {}), value) as unknown as Cut
}

/** A face or edge the user picked, by its position in the last build. */
export interface Target {
  part: string
  kind: 'face' | 'edge'
  index: number
}

export function parseTargets(value: unknown): [Target, Target] {
  const target = shape({ part: id, kind: oneOf(['face', 'edge']), index: whole(0, 1e6) }, {})
  if (!Array.isArray(value) || value.length !== 2) throw new Refusal('Pick two things to measure between')
  return value.map((entry: unknown) => {
    if (!isRecord(entry)) throw new Refusal('Invalid selection')
    return readShape(target, entry)
  }) as unknown as [Target, Target]
}

/** How far each part is pulled out in an exploded view. */
export type Shifts = Record<string, Vec3>
export function parseShifts(value: unknown): Shifts {
  if (!isRecord(value)) throw new Refusal('Invalid exploded view')
  return Object.fromEntries(Object.entries(value).map(([part, shift]) => [id.read(part, 'part'), vector.read(shift, 'shift')]))
}

export const FACE_KINDS = ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'other'] as const
export const EDGE_LINES = ['line', 'circle', 'other'] as const

/** Worked out from the true surfaces, not measured on triangles. */
export interface CadFace {
  kind: (typeof FACE_KINDS)[number]
  area: number
  middle: Vec3
  radius?: number
  /** Which way a plane faces, or a round face's axis. */
  direction?: Vec3
  /** A point on the axis of something round. */
  center?: Vec3
  /** Lies in the plane that cuts the model open. */
  cut?: true
  /** How many entries of `corners` belong to it. */
  corners: number
}
export interface CadEdge {
  kind: (typeof EDGE_LINES)[number]
  length: number
  middle: Vec3
  radius?: number
  direction?: Vec3
  center?: Vec3
  /** How many points of `lines` belong to it. */
  points: number
}

export interface CadBody {
  /** The part it shows. */
  id: string
  /** Everything is where it belongs in the assembly. */
  points: Float32Array<ArrayBuffer>
  /** Which way the true surface faces at each point, for the light. */
  normals: Float32Array<ArrayBuffer>
  corners: Uint32Array<ArrayBuffer>
  lines: Float32Array<ArrayBuffer>
  faces: CadFace[]
  edges: CadEdge[]
  volume: number
  area: number
  center: Vec3
  min: Vec3
  max: Vec3
  solids: number
}

export interface Measurement {
  distance: number
  from: Vec3
  to: Vec3
  /** 0 to 90. Missing when one of them has no direction. */
  angle?: number
  /** Between the middle lines of two parallel round things, such as holes. */
  axes?: number
}

export interface Clash {
  parts: [string, string]
  volume: number
}

export const VIEW_NAMES = ['front', 'top', 'right', 'iso', 'section'] as const
export type ViewName = (typeof VIEW_NAMES)[number]

/** One view of a drawing, flat, in millimetres with Y up. */
export interface DrawnView {
  name: ViewName
  visible: Point[][]
  hidden: Point[][]
  circles: { at: Point; radius: number }[]
  /** Cut faces. The first loop is the outside, the others are holes. */
  hatched: { part: string; loops: Point[][] }[]
  min: Point
  max: Point
}

/** A part from a STEP file. */
export interface StepPart {
  name: string
  index: number
  position: Vec3
  rotation: Vec3
}
export interface StepImport {
  source: string
  parts: StepPart[]
  /** How many entries had only surfaces and no body. */
  skipped: number
}
