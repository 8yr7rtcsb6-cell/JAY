import { Matrix4, Vector3, type BufferGeometry } from 'three'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import { UNITS, type Asset } from '@shared/assets'
import type { MeshSource, SceneObject, Vec3 } from '@shared/scene'
import { transformOf } from '@/features/stage/tree'
import { fieldsOf } from './materials'
import type { Model } from './model'

/** Millimetres. Anything outside of this is hard to see or doesn't fit the grid. */
const COMFORTABLE = { min: 10, max: 250, instead: 100 }
/** From here on, finding what is under a fingertip needs an index. */
const MANY_TRIANGLES = 5000

const whenIdle = (work: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(work, { timeout: 2000 })
  else work()
}

/** From the file's units and up axis to millimetres with Y up. */
const conversion = ({ scale, up }: Pick<MeshSource, 'scale' | 'up'>): Matrix4 =>
  new Matrix4()
    .makeScale(scale, scale, scale)
    .multiply(up === 'z' ? new Matrix4().makeRotationX(-Math.PI / 2) : new Matrix4())

/** Width, height and depth in millimetres, as they really are. */
export function realSize({ stats, unit, up }: Pick<Asset, 'stats' | 'unit' | 'up'>): Vec3 {
  const [x, y, z] = stats.size
  const scale = UNITS[unit]
  return up === 'z' ? [x * scale, z * scale, y * scale] : [x * scale, y * scale, z * scale]
}

/** How much smaller or larger than in reality an asset is placed. 1 for most. */
export function fitFor(asset: Pick<Asset, 'stats' | 'unit' | 'up' | 'made'>): number {
  // Millimetres are the point of a model made here.
  if (asset.made) return 1
  const longest = Math.max(...realSize(asset))
  if (longest >= COMFORTABLE.min && longest <= COMFORTABLE.max) return 1
  return COMFORTABLE.instead / longest
}

/** The body in millimetres, ready to draw and to pick. */
export function bake(geometry: BufferGeometry, source: Pick<MeshSource, 'scale' | 'up'>): BufferGeometry {
  const baked = geometry.clone().applyMatrix4(conversion(source))
  baked.computeBoundingBox()
  baked.computeBoundingSphere()
  if ((baked.index?.count ?? baked.getAttribute('position').count) / 3 > MANY_TRIANGLES) {
    // Later, so that a large body appears first. Until then picking works too, only slower. `indirect`
    // leaves the order of the triangles alone, because by then they are with the graphics card.
    whenIdle(() => (baked.boundsTree = new MeshBVH(baked, { indirect: true })))
  }
  return baked
}
export { acceleratedRaycast }

export type NewObject = Omit<SceneObject, 'id' | 'parentId'> & { parent: number | null }

/**
 * Turns a model into objects for the workspace, standing on the grid. One body stays one object,
 * several get a group around them. `parent` is a position in the returned list.
 */
export function objectsFor(asset: Asset, model: Model, [x, z]: [x: number, z: number]): NewObject[] {
  const scale = UNITS[asset.unit] * fitFor(asset)
  const { up } = asset
  const convert = conversion({ scale, up })
  const back = convert.clone().invert()
  const box = model.box.clone().applyMatrix4(convert)
  const middle = box.getCenter(new Vector3())
  const root: Vec3 = [x, middle.y - box.min.y, z]

  const plain = { color: '#ffffff', opacity: 1, roughness: 0.4, metalness: 0, wireframe: false, brightness: 0.5 }
  const single = model.parts.length === 1
  const objects: NewObject[] = single
    ? []
    : [{ ...plain, kind: 'group', name: asset.name, parent: null, position: root, rotation: [0, 0, 0], scale: [1, 1, 1] }]

  for (const { name, parent, matrix, mesh } of model.parts) {
    const place = convert.clone().multiply(matrix).multiply(back)
    // Everything is seen from the middle of the model from now on.
    if (parent === null) place.premultiply(new Matrix4().makeTranslation(middle.clone().negate()))
    if (single) place.premultiply(new Matrix4().makeTranslation(...root))
    const body = mesh === null ? undefined : model.meshes[mesh]
    objects.push({
      ...plain,
      ...(body ? fieldsOf(body.material) : {}),
      ...transformOf(place),
      kind: body ? 'mesh' : 'group',
      name: single ? asset.name : name,
      parent: single ? null : parent === null ? 0 : parent + 1,
      ...(body && mesh !== null ? { source: { asset: asset.id, mesh, scale, up } } : {})
    })
  }
  return objects
}
