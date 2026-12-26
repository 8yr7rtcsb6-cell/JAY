import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneObject } from '@shared/scene'
import { geometryOf } from './body'
import { withContents, worldMatrix } from './tree'

const STRAIGHT = 1e-6

/** Whether a box around the object is also a box after this change, so its corners are enough. */
function isStraight(matrix: Matrix4): boolean {
  const columns = [new Vector3(), new Vector3(), new Vector3()] as const
  matrix.extractBasis(...columns)
  return columns.every((column) => {
    const length = column.length() || 1
    return column.toArray().filter((part) => Math.abs(part) > STRAIGHT * length).length <= 1
  })
}

interface Options {
  /** Looks at the objects from turned axes. */
  frame?: Matrix4
  /** Leaves out what is attached. */
  alone?: boolean
}

/** The exact space objects take up, in the scene. Empty when nothing in them has a known size. */
export function boxOf(objects: SceneObject[], ids: string[], { frame = new Matrix4(), alone = false }: Options = {}): Box3 {
  const box = new Box3()
  const point = new Vector3()
  const inside = alone ? objects.filter(({ id }) => ids.includes(id)) : withContents(objects, ids)
  for (const object of inside) {
    // A lamp inside a model gives light. It isn't part of the shape.
    if (object.kind === 'group' || (object.kind === 'lamp' && !ids.includes(object.id))) continue
    const geometry = geometryOf(object)
    if (!geometry) continue
    const matrix = frame.clone().multiply(worldMatrix(objects, object.id))
    if (isStraight(matrix)) {
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (geometry.boundingBox) box.union(geometry.boundingBox.clone().applyMatrix4(matrix))
      continue
    }
    const points = geometry.getAttribute('position')
    for (let index = 0; index < points.count; index++) {
      box.expandByPoint(point.fromBufferAttribute(points, index).applyMatrix4(matrix))
    }
  }
  return box
}

/**
 * The axes "tall", "wide" and "deep" belong to: those of the scene, or the object's own once it is
 * turned by anything but quarter turns.
 */
export function axesOf(objects: SceneObject[], id: string): Matrix4 {
  const matrix = worldMatrix(objects, id)
  if (isStraight(matrix)) return new Matrix4()
  const turn = new Quaternion()
  matrix.decompose(new Vector3(), turn, new Vector3())
  return new Matrix4().makeRotationFromQuaternion(turn)
}
