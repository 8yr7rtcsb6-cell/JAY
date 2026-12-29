import {
  EDGE_LINES,
  FACE_KINDS,
  VIEW_NAMES,
  type CadBody,
  type CadEdge,
  type CadFace,
  type Clash,
  type DrawnView,
  type Measurement,
  type Point,
  type StepPart
} from '@shared/cad'
import type { MeshFacts } from '@shared/engineering'
import type { Vec3 } from '@shared/scene'
import { isRecord } from '../services/guards'
import { WorkError } from './launch'

/**
 * Reads what a worker wrote. The worker had a file from outside open, so its answer counts as
 * coming from outside too: every number is checked before the window draws it.
 */

function fail(): never {
  throw new WorkError('The program’s answer couldn’t be read.')
}
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : fail())
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : fail())
const real = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : fail())
const count = (value: unknown): number => (Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fail())
const words = (value: unknown): string => (typeof value === 'string' ? value : fail())
const one = <T extends string>(options: readonly T[], value: unknown): T => options.find((option) => option === value) ?? fail()
function vec3(value: unknown): Vec3 {
  const [x, y, z, ...more] = list(value)
  return more.length === 0 ? [real(x), real(y), real(z)] : fail()
}
function point(value: unknown): Point {
  const [x, y, ...more] = list(value)
  return more.length === 0 ? [real(x), real(y)] : fail()
}
const maybe = <K extends string, T>(name: K, value: unknown, read: (value: unknown) => T): { [P in K]?: T } =>
  value === undefined ? {} : ({ [name]: read(value) } as { [P in K]?: T })

const face = (value: unknown): CadFace => {
  const entry = record(value)
  return {
    kind: one(FACE_KINDS, entry['kind']),
    area: real(entry['area']),
    middle: vec3(entry['middle']),
    corners: count(entry['corners']),
    ...maybe('radius', entry['radius'], real),
    ...maybe('direction', entry['direction'], vec3),
    ...maybe('center', entry['center'], vec3),
    ...(entry['cut'] === true ? { cut: true as const } : {})
  }
}
const edge = (value: unknown): CadEdge => {
  const entry = record(value)
  return {
    kind: one(EDGE_LINES, entry['kind']),
    length: real(entry['length']),
    middle: vec3(entry['middle']),
    points: count(entry['points']),
    ...maybe('radius', entry['radius'], real),
    ...maybe('direction', entry['direction'], vec3),
    ...maybe('center', entry['center'], vec3)
  }
}
const sum = (numbers: number[]): number => numbers.reduce((total, next) => total + next, 0)

export function readBodies(result: Record<string, unknown>, bytes: Uint8Array<ArrayBuffer>): CadBody[] {
  const [points = 0, corners = 0, lines = 0, normals = 0] = list(result['lengths']).map(count)
  if ((points + corners + lines + normals) * 4 !== bytes.length || normals !== points) return fail()
  // Every computer JAY runs on stores numbers the way the worker writes them.
  const allPoints = new Float32Array(bytes.buffer, 0, points)
  const allCorners = new Uint32Array(bytes.buffer, points * 4, corners)
  const allLines = new Float32Array(bytes.buffer, (points + corners) * 4, lines)
  const allNormals = new Float32Array(bytes.buffer, (points + corners + lines) * 4, normals)
  if (![allPoints, allLines, allNormals].every((numbers) => numbers.every(Number.isFinite))) return fail()
  let [atPoint, atCorner, atLine] = [0, 0, 0]
  const bodies = list(result['parts']).map((value): CadBody => {
    const part = record(value)
    const faces = list(part['faces']).map(face)
    const edges = list(part['edges']).map(edge)
    const own = count(part['points'])
    const [ownPoints, ownCorners, ownLines] = [own * 3, sum(faces.map((entry) => entry.corners)), sum(edges.map((entry) => entry.points)) * 3]
    const body: CadBody = {
      id: words(part['id']),
      normals: allNormals.slice(atPoint, atPoint + ownPoints),
      points: allPoints.slice(atPoint, (atPoint += ownPoints)),
      corners: allCorners.slice(atCorner, (atCorner += ownCorners)),
      lines: allLines.slice(atLine, (atLine += ownLines)),
      faces,
      edges,
      volume: real(part['volume']),
      area: real(part['area']),
      center: vec3(part['center']),
      min: vec3(part['min']),
      max: vec3(part['max']),
      solids: count(part['solids'])
    }
    if (body.corners.some((corner) => corner >= own)) return fail()
    return body
  })
  return atPoint === points && atCorner === corners && atLine === lines ? bodies : fail()
}

export const readMeasurement = (result: Record<string, unknown>): Measurement => ({
  distance: real(result['distance']),
  from: vec3(result['from']),
  to: vec3(result['to']),
  ...maybe('angle', result['angle'], real),
  ...maybe('axes', result['axes'], real)
})

export const readClashes = (result: Record<string, unknown>): Clash[] =>
  list(result['clashes']).map((value) => {
    const [a, b] = list(record(value)['parts'])
    return { parts: [words(a), words(b)], volume: real(record(value)['volume']) }
  })

const paths = (value: unknown): Point[][] => list(value).map((path) => list(path).map(point))

export const readViews = (result: Record<string, unknown>): DrawnView[] =>
  list(result['views']).map((value) => {
    const view = record(value)
    return {
      name: one(VIEW_NAMES, view['name']),
      visible: paths(view['visible']),
      hidden: paths(view['hidden']),
      circles: list(view['circles']).map((circle) => ({ at: point(record(circle)['at']), radius: real(record(circle)['radius']) })),
      hatched: list(view['hatched'] ?? []).map((area) => ({ part: words(record(area)['part']), loops: paths(record(area)['loops']) })),
      min: point(view['min']),
      max: point(view['max'])
    }
  })

/** Names come from the file, so they are cut to one short line. */
export const readStepParts = (result: Record<string, unknown>): StepPart[] =>
  list(result['parts']).map((value, index) => {
    const part = record(value)
    const name = words(part['name']).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 80)
    return { name: name || `Part ${index + 1}`, index, position: vec3(part['position']), rotation: vec3(part['rotation']) }
  })

export function readMeshFacts(value: unknown): MeshFacts {
  const facts = record(value)
  return {
    triangles: count(facts['triangles']),
    volume: real(facts['volume']),
    area: real(facts['area']),
    openEdges: count(facts['openEdges'])
  }
}
export const readMeshFactsList = (value: unknown): MeshFacts[] => list(value).map(readMeshFacts)
