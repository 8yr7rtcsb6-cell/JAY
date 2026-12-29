import type { CadBody, CadPart, Feature, FeatureKind, Profile, ProfileKind } from '@shared/cad'
import { toPart } from './place'

/** Names, short descriptions and sensible first values. No React and no state. */

export const FEATURE_NAMES: Record<FeatureKind, string> = {
  extrude: 'Extrude',
  revolve: 'Revolve',
  hole: 'Hole',
  fillet: 'Fillet',
  chamfer: 'Chamfer',
  hollow: 'Hollow out',
  mirror: 'Mirror',
  repeat: 'Repeat',
  combine: 'Combine with a part',
  body: 'Imported body'
}
export const PROFILE_NAMES: Record<ProfileKind, string> = {
  rectangle: 'Rectangle',
  circle: 'Circle',
  slot: 'Slot',
  polygon: 'Polygon',
  path: 'Points'
}
/** What people can add themselves. Bodies come from STEP files. */
export const ADDABLE = ['extrude', 'revolve', 'hole', 'fillet', 'chamfer', 'hollow', 'mirror', 'repeat', 'combine'] as const
export type Addable = (typeof ADDABLE)[number]

const round = (value: number): number => Math.round(value * 100) / 100
export const mm = (value: number): string => String(round(value))

export function describeProfile(profile: Profile): string {
  switch (profile.kind) {
    case 'circle':
      return `Ø ${mm(profile.diameter)}`
    case 'polygon':
      return `${profile.sides} sides, ${mm(profile.across)} across`
    case 'path':
      return `${profile.points.length} points`
    default:
      return `${mm(profile.width)} × ${mm(profile.height)}`
  }
}

export function describe(feature: Feature, parts: CadPart[]): string {
  switch (feature.do) {
    case 'extrude':
      return `${describeProfile(feature.profile)}, ${mm(feature.distance)} ${feature.mode === 'add' ? 'high' : 'deep'}`
    case 'revolve':
      return `${describeProfile(feature.profile)}, ${mm(feature.angle)}° around ${feature.axis.toUpperCase()}`
    case 'hole':
      return `${feature.points.length > 1 ? `${feature.points.length} × ` : ''}Ø ${mm(feature.diameter)}, ${feature.depth ? `${mm(feature.depth)} deep` : 'through'}`
    case 'fillet':
      return `R ${mm(feature.size)}, ${feature.edges === 'picked' ? `${feature.near?.length ?? 0} picked` : feature.edges}`
    case 'chamfer':
      return `${mm(feature.size)}, ${feature.edges === 'picked' ? `${feature.near?.length ?? 0} picked` : feature.edges}`
    case 'hollow':
      return `Walls of ${mm(feature.thickness)} mm${feature.open && feature.open !== 'none' ? `, ${feature.open} open` : ''}`
    case 'mirror':
      return `Across ${feature.axis.toUpperCase()} = ${mm(feature.at ?? 0)}${feature.alone ? ', image only' : ''}`
    case 'repeat':
      return feature.way === 'line'
        ? `${feature.count} × along ${feature.axis.toUpperCase()}, ${mm(feature.spacing ?? 0)} apart`
        : `${feature.count} × around ${feature.axis.toUpperCase()}${feature.angle && feature.angle < 360 ? `, ${mm(feature.angle)}°` : ''}`
    case 'combine':
      return parts.find(({ id }) => id === feature.part)?.name ?? 'Missing part'
    case 'body':
      return 'From a STEP file'
  }
}

export const newProfile = (kind: ProfileKind, size = 20): Profile => {
  switch (kind) {
    case 'rectangle':
      return { kind, width: size * 2, height: size }
    case 'circle':
      return { kind, diameter: size }
    case 'slot':
      return { kind, width: size * 2, height: size / 2 }
    case 'polygon':
      return { kind, sides: 6, across: size }
    case 'path':
      return { kind, points: [[0, 0], [size, 0], [size, size / 2], [size / 2, size / 2], [size / 2, size], [0, size]] }
  }
}

/** A new feature that usually works on the part as it is, so there is something to see and change. */
export function newFeature(kind: Addable, part: CadPart, body: CadBody | undefined, others: CadPart[]): Feature | null {
  const id = crypto.randomUUID()
  // The part may be turned, so this is only as good as a first guess has to be.
  const high = body ? toPart(part, body.max) : null
  const low = body ? toPart(part, body.min) : null
  const middle = (axis: 0 | 1): number => (high && low ? round((high[axis] + low[axis]) / 2) : 0)
  const narrow = body ? Math.min(...body.max.map((value, axis) => value - (body.min[axis] ?? 0))) : 20
  const wide = body ? Math.min(body.max[0] - body.min[0], body.max[1] - body.min[1]) : 40
  switch (kind) {
    case 'extrude':
      return body
        ? {
            id, do: kind, mode: 'add', plane: 'top', offset: round(Math.max(high?.[2] ?? 0, low?.[2] ?? 0)), distance: 10,
            profile: { kind: 'circle', diameter: Math.max(1, Math.round(wide / 2)), at: [middle(0), middle(1)] }
          }
        : { id, do: kind, mode: 'add', plane: 'top', distance: 10, profile: { kind: 'rectangle', width: 60, height: 40 } }
    case 'revolve':
      return { id, do: kind, mode: 'add', axis: 'z', angle: 360, profile: { kind: 'path', points: [[0, 0], [20, 0], [20, 5], [8, 5], [8, 30], [0, 30]] } }
    case 'hole':
      return { id, do: kind, side: 'top', diameter: 6.6, points: [[middle(0), middle(1)]] }
    case 'fillet':
    case 'chamfer':
      return { id, do: kind, edges: 'top', size: Math.max(0.2, Math.min(2, Math.round(narrow) / 10)) }
    case 'hollow':
      return { id, do: kind, thickness: Math.max(0.4, Math.min(2, Math.round(narrow) / 10)), open: 'top' }
    case 'mirror':
      // At its right side, so that the image is next to it.
      return { id, do: kind, axis: 'x', at: round(Math.max(high?.[0] ?? 0, low?.[0] ?? 0)) }
    case 'repeat':
      return { id, do: kind, way: 'line', axis: 'x', count: 3, spacing: Math.max(1, Math.ceil(Math.abs((high?.[0] ?? 20) - (low?.[0] ?? 0)) + 5)) }
    case 'combine': {
      const [other] = others
      return other ? { id, do: kind, mode: 'cut', part: other.id } : null
    }
  }
}

/** Usual sizes in millimetres: medium clearance (ISO 273), tap drill for coarse thread, and room for heads. */
export const SCREWS = [
  { name: 'M3', clearance: 3.4, tap: 2.5, socket: [6.5, 3.4], flat: 6.72 },
  { name: 'M4', clearance: 4.5, tap: 3.3, socket: [8, 4.4], flat: 8.96 },
  { name: 'M5', clearance: 5.5, tap: 4.2, socket: [10, 5.4], flat: 11.2 },
  { name: 'M6', clearance: 6.6, tap: 5, socket: [11, 6.4], flat: 13.44 },
  { name: 'M8', clearance: 9, tap: 6.8, socket: [15, 8.6], flat: 17.92 },
  { name: 'M10', clearance: 11, tap: 8.5, socket: [18, 10.6], flat: 22.4 },
  { name: 'M12', clearance: 13.5, tap: 10.2, socket: [20, 12.6], flat: 26.88 }
] as const

/** Points as people type them: one per line, two numbers each. Null when a line isn't that. */
export function readPoints(text: string): [number, number][] | null {
  const lines = text.split('\n').filter((line) => line.trim())
  const points = lines.map((line): [number, number] | null => {
    const [x, y, ...more] = line.trim().split(/\s*[,;]\s*|\s+/).map(Number)
    return more.length === 0 && Number.isFinite(x) && Number.isFinite(y) ? [Number(x), Number(y)] : null
  })
  return points.length > 0 && points.every((point) => point !== null) ? points : null
}
export const writePoints = (points: [number, number][]): string => points.map(([x, y]) => `${mm(x)}, ${mm(y)}`).join('\n')

export const pointsOnCircle = (count: number, diameter: number, [x, y]: [number, number]): [number, number][] =>
  Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * 2 * Math.PI
    return [Math.round((x + (Math.cos(angle) * diameter) / 2) * 1e4) / 1e4, Math.round((y + (Math.sin(angle) * diameter) / 2) * 1e4) / 1e4]
  })
export const pointsOnCorners = (width: number, height: number, [x, y]: [number, number]): [number, number][] => [
  [x - width / 2, y - height / 2], [x + width / 2, y - height / 2], [x + width / 2, y + height / 2], [x - width / 2, y + height / 2]
]
