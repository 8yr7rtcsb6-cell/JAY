import { Vector3, type BufferGeometry } from 'three'
import type { SceneObject, Vec3 } from '@shared/scene'
import { bodyOf, type Body } from '@/stores/assets'
import { BULB, geometryFor, isShape } from './objects'

/** The imported body an object shows, once its model is open. */
export const importedBody = ({ source }: SceneObject): Body | null => (source ? bodyOf(source) : null)

/** What an object looks like, whether it is a shape, a lamp or imported. */
export function geometryOf(object: SceneObject): BufferGeometry | null {
  if (isShape(object.kind)) return geometryFor(object.kind)
  if (object.kind === 'lamp') return BULB
  return importedBody(object)?.geometry ?? null
}

/** Width, height and depth in millimetres before scaling. Null for a group, or before its model is open. */
export function sizeOf(object: SceneObject): Vec3 | null {
  const geometry = geometryOf(object)
  if (!geometry || object.kind === 'lamp') return null
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  return geometry.boundingBox?.getSize(new Vector3()).toArray() ?? null
}
