import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three'
import type { SceneObject, Vec3 } from '@shared/scene'
import { geometryOf, sizeOf } from '@/features/stage/body'
import type { PlanPart, PlanShape, Turn } from './types'

/** Rings are cut into this many pieces like a cake, so their hole stays open. */
const PIECES: Partial<Record<SceneObject['kind'], number>> = { torus: 16, tube: 16, gear: 12 }
/** A convex shape of many corners is slow and looks no different. */
const MOST_CORNERS = 120
/** Rings have many pieces, so each of them gets fewer. */
const MOST_PER_PIECE = 28
const STRAIGHT = 1e-4

const NOWHERE: Vec3 = [0, 0, 0]
const UNTURNED: Turn = [0, 0, 0, 1]

function cornersOf(geometry: BufferGeometry, matrix: Matrix4): Vector3[] {
  const points = geometry.getAttribute('position')
  return Array.from({ length: points.count }, (_, index) => new Vector3().fromBufferAttribute(points, index).applyMatrix4(matrix))
}

const flat = (points: Vector3[]): Float32Array => new Float32Array(points.flatMap((point) => point.toArray()))

/** Drops repeated corners, and those that can't matter for the outside of a shape. */
function outside(points: Vector3[], most = MOST_CORNERS): Vector3[] {
  const single = [...new Map(points.map((point) => [point.toArray().map((value) => value.toFixed(3)).join(), point])).values()]
  if (single.length <= most) return single
  const picked = new Set<Vector3>()
  for (let index = 0; index < most; index++) {
    // Evenly spread directions around a ball.
    const y = 1 - (2 * index + 1) / most
    const around = index * Math.PI * (3 - Math.sqrt(5))
    const direction = new Vector3(Math.cos(around) * Math.sqrt(1 - y * y), y, Math.sin(around) * Math.sqrt(1 - y * y))
    let best = single[0]
    let furthest = -Infinity
    for (const point of single) {
      const reach = point.dot(direction)
      if (reach > furthest) [best, furthest] = [point, reach]
    }
    if (best) picked.add(best)
  }
  return [...picked]
}

function indexOf(geometry: BufferGeometry): Uint32Array {
  const { index } = geometry
  return index ? Uint32Array.from(index.array) : Uint32Array.from({ length: geometry.getAttribute('position').count }, (_, corner) => corner)
}

/** Cubic millimetres inside a surface. Only right when it is closed. */
export function volumeOf(geometry: BufferGeometry, matrix: Matrix4): number {
  const points = cornersOf(geometry, matrix)
  const corners = indexOf(geometry)
  let sum = 0
  for (let index = 0; index + 2 < corners.length; index += 3) {
    const [a, b, c] = [points[corners[index] ?? 0], points[corners[index + 1] ?? 0], points[corners[index + 2] ?? 0]]
    if (a && b && c) sum += a.dot(b.clone().cross(c))
  }
  return Math.abs(sum / 6)
}

/** Ball, cylinder and the like, as long as the object isn't stretched into something else. */
function simple(kind: SceneObject['kind'], [width, height, depth]: Vec3): PlanShape | null {
  const round = Math.abs(width - depth) < STRAIGHT * width
  switch (kind) {
    case 'box':
      return { type: 'box', half: [width / 2, height / 2, depth / 2] }
    case 'sphere':
      return round && Math.abs(width - height) < STRAIGHT * width ? { type: 'ball', radius: width / 2 } : null
    case 'cylinder':
    case 'cone':
      return round ? { type: kind, half: height / 2, radius: width / 2 } : null
    default:
      return null
  }
}

export interface Solid {
  parts: Omit<PlanPart, 'mass'>[]
  /** mm³ */
  volume: number
  /** Whether an imported model was wrapped, which closes its holes and dents. */
  wrapped: boolean
}

/**
 * What an object is for the calculation, seen from the body it belongs to. `exact` keeps every
 * triangle of an imported model, which only works for something that doesn't move freely.
 */
export function solidOf(object: SceneObject, matrix: Matrix4, exact: boolean): Solid | null {
  const geometry = geometryOf(object)
  const size = sizeOf(object)
  if (!geometry || !size) return null
  const position = new Vector3()
  const turn = new Quaternion()
  const scale = new Vector3()
  matrix.decompose(position, turn, scale)
  const again = new Matrix4().compose(position, turn, scale)
  const skewed = again.elements.some((value, index) => Math.abs(value - (matrix.elements[index] ?? 0)) > STRAIGHT * Math.max(1, Math.abs(value)))

  const box = size.map((side, axis) => side * scale.getComponent(axis)) as Vec3
  const space = box[0] * box[1] * box[2]
  const measured = volumeOf(geometry, matrix)
  // An open or broken surface gives nonsense. Half of the box around it is a fair guess then.
  const volume = measured > space * 0.001 && measured <= space * 1.001 ? measured : space / 2
  const whole = (shape: PlanShape): Solid => ({ parts: [{ shape, position: NOWHERE, turn: UNTURNED }], volume, wrapped: false })

  const basic = skewed ? null : simple(object.kind, box)
  if (basic) {
    const { x, y, z, w } = turn
    return { ...whole(basic), parts: [{ shape: basic, position: position.toArray(), turn: [x, y, z, w] }] }
  }
  if (object.kind === 'mesh' && exact) return whole({ type: 'mesh', points: flat(cornersOf(geometry, matrix)), corners: indexOf(geometry) })

  const pieces = PIECES[object.kind]
  if (!pieces) return { ...whole({ type: 'hull', points: flat(outside(cornersOf(geometry, matrix))) }), wrapped: object.kind === 'mesh' }
  const inside = cornersOf(geometry, new Matrix4())
  const width = (2 * Math.PI) / pieces
  const parts = Array.from({ length: pieces }, (_, piece) => {
    const middle = (piece + 0.5) * width
    const slice = inside.filter(({ x, z }) => {
      const away = Math.atan2(z, x) - middle
      return Math.abs(Math.atan2(Math.sin(away), Math.cos(away))) <= width / 2 + 1e-3
    })
    const shape: PlanShape = { type: 'hull', points: flat(outside(slice.map((point) => point.clone().applyMatrix4(matrix)), MOST_PER_PIECE)) }
    return { shape, position: NOWHERE, turn: UNTURNED }
  })
  return { parts, volume, wrapped: false }
}
