import { Matrix4, Vector3 } from 'three'
import type { MeshStep } from '@shared/engineering'
import type { SceneObject } from '@shared/scene'
import { ModelError } from '@/lib/models/model'
import { useAssets } from '@/stores/assets'
import { geometryOf } from './body'
import { isSolid } from './objects'
import { withContents, worldMatrix } from './tree'

/** Opens what is needed first. Fails rather than leaving a body out. */
export async function openBodies(objects: SceneObject[], ids: string[]): Promise<void> {
  for (const { name, source } of withContents(objects, ids)) {
    if (source && !(await useAssets.getState().ensure(source.asset))?.meshes[source.mesh]) {
      throw new ModelError(`${name} can’t be opened. Import it again, or delete it here first.`)
    }
  }
}

/**
 * An object and all it holds as binary STL, where it is in the workspace. Z points up in the file,
 * as in Blender. Null when there is nothing solid in it.
 */
export function stlOf(objects: SceneObject[], id: string): Uint8Array<ArrayBuffer> | null {
  const bodies = withContents(objects, [id]).flatMap((object) => {
    const geometry = isSolid(object.kind) ? geometryOf(object) : null
    return geometry ? [{ geometry, matrix: new Matrix4().makeRotationX(Math.PI / 2).multiply(worldMatrix(objects, object.id)) }] : []
  })
  const count = bodies.reduce((sum, { geometry }) => sum + (geometry.index?.count ?? geometry.getAttribute('position').count) / 3, 0)
  if (count === 0) return null
  const view = new DataView(new ArrayBuffer(84 + count * 50))
  view.setUint32(80, count, true)
  let at = 84
  const point = new Vector3()
  for (const { geometry, matrix } of bodies) {
    const points = geometry.getAttribute('position')
    // A mirrored body would be inside out otherwise.
    const order = matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
    const total = geometry.index?.count ?? points.count
    for (let corner = 0; corner < total; corner += 3) {
      for (const [place, offset] of order.entries()) {
        const index = geometry.index?.getX(corner + offset) ?? corner + offset
        point.fromBufferAttribute(points, index).applyMatrix4(matrix)
        view.setFloat32(at + 12 + place * 12, point.x, true)
        view.setFloat32(at + 16 + place * 12, point.y, true)
        view.setFloat32(at + 20 + place * 12, point.z, true)
      }
      at += 50
    }
  }
  return new Uint8Array(view.buffer)
}

/** The workspace has Y up and Blender has Z up, so what is depth here runs backwards along Y there. */
export function toBlender(step: MeshStep): MeshStep {
  if (step.do !== 'slice' || step.axis === 'x') return step
  if (step.axis === 'y') return { ...step, axis: 'z' }
  return { ...step, axis: 'y', at: -step.at, keep: step.keep === 'below' ? 'above' : 'below' }
}
