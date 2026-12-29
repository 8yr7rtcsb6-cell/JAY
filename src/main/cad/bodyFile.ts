import { isRecord } from '../services/guards'
import { isOwnBody, MARK } from './keep'
import { isClosed, Refused, type Facet, type Solid } from './solid'
import type { Surface } from './surface'
import { nth, vec, type Vec } from './vec'

const triple = ({ x, y, z }: Vec): number[] => [x, y, z]

/** How JAY keeps a body from a STEP file, so that the file has to be read only once. */
export function packBody({ points, facets }: Solid): Uint8Array<ArrayBuffer> {
  const surfaces = new Map<string, number>()
  const packed = facets.map(({ surface, normal, level, loops }) => {
    const { kind, ...rest } = surface
    const text = JSON.stringify({ kind, ...Object.fromEntries(Object.entries(rest).map(([name, value]) => [name, typeof value === 'number' ? value : triple(value as Vec)])) })
    const number = surfaces.get(text) ?? surfaces.size
    surfaces.set(text, number)
    return [number, ...triple(normal), level, loops]
  })
  return Buffer.from(`${MARK}{"points":${JSON.stringify(points.flatMap(triple))},"surfaces":[${[...surfaces.keys()].join()}],"facets":${JSON.stringify(packed)}}`)
}

/** Backups come from outside, so a body counts only when all of it makes sense. */
export function unpackBody(bytes: Uint8Array): Solid {
  const fail = (): never => {
    throw new Refused('damaged')
  }
  if (!isOwnBody(bytes)) return fail()
  let read: unknown
  try {
    read = JSON.parse(Buffer.from(bytes.subarray(MARK.length)).toString('utf8'))
  } catch {
    return fail()
  }
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : fail())
  const real = (value: unknown): number => (typeof value === 'number' && Math.abs(value) < 1e9 ? value : fail())
  const place = (value: unknown): Vec => {
    const [x, y, z] = list(value)
    return vec(real(x), real(y), real(z))
  }
  const way = (value: unknown): Vec => {
    const a = place(value)
    return Math.abs(Math.hypot(a.x, a.y, a.z) - 1) < 1e-6 ? a : fail()
  }
  const above0 = (value: unknown): number => (real(value) > 0 ? real(value) : fail())
  const surfaceOf = (value: unknown): Surface => {
    if (!isRecord(value)) return fail()
    const { kind, origin, axis, radius, minor, slope } = value
    switch (kind) {
      case 'plane':
      case 'other':
        return { kind }
      case 'cylinder':
        return { kind, origin: place(origin), axis: way(axis), radius: above0(radius) }
      case 'cone':
        return { kind, origin: place(origin), axis: way(axis), slope: above0(slope) }
      case 'sphere':
        return { kind, origin: place(origin), radius: above0(radius) }
      case 'torus':
        return { kind, origin: place(origin), axis: way(axis), radius: above0(radius), minor: above0(minor) }
      default:
        return fail()
    }
  }
  if (!isRecord(read)) return fail()
  const numbers = list(read['points'])
  if (numbers.length % 3 !== 0) return fail()
  const points: Vec[] = []
  for (let i = 0; i < numbers.length; i += 3) points.push(vec(real(numbers[i]), real(numbers[i + 1]), real(numbers[i + 2])))
  const surfaces = list(read['surfaces']).map(surfaceOf)
  const facets = list(read['facets']).map((entry): Facet => {
    const [surface, x, y, z, level, loops] = list(entry)
    const own = surfaces[real(surface)]
    if (!own) return fail()
    return {
      surface: own,
      normal: way([x, y, z]),
      level: real(level),
      loops: list(loops).map((loop) => {
        const ids = list(loop).map((id) => (Number.isInteger(id) && points[Number(id)] ? Number(id) : fail()))
        return ids.length >= 3 ? ids : fail()
      })
    }
  })
  const solid = { points, facets }
  if (facets.length < 4 || nth(facets, 0).loops.length === 0 || !isClosed(solid)) return fail()
  return solid
}
