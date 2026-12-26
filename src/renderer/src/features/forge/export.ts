import { Box3, BufferAttribute, Color, Group, Mesh, MeshStandardMaterial, Vector3, type BufferGeometry, type Object3D } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import type { AssetFormat } from '@shared/assets'
import type { SceneObject } from '@shared/scene'
import { geometryOf, importedBody } from '@/features/stage/body'
import { isSolid } from '@/features/stage/objects'
import { childrenOf } from '@/features/stage/tree'
import { dress } from '@/lib/models/materials'
import { ModelError } from '@/lib/models/model'
import { useAssets } from '@/stores/assets'

function buildNode(object: SceneObject): Object3D {
  const geometry = isSolid(object.kind) ? geometryOf(object) : null
  if (!geometry) return new Group()
  const body = importedBody(object)
  if (body) return new Mesh(geometry, dress(body.material, object))
  const { color, opacity, roughness, metalness } = object
  const transparent = opacity < 1
  return new Mesh(geometry, new MeshStandardMaterial({ color, opacity, roughness, metalness, transparent }))
}

/** Everything with a surface, and groups. Lamps light the workspace and aren't part of the model. */
function build(objects: SceneObject[], parentId: string | null = null, parent: Object3D = new Group()): Object3D {
  for (const object of childrenOf(objects, parentId)) {
    if (object.kind === 'lamp') continue
    const node = buildNode(object)
    node.name = object.name
    node.position.fromArray(object.position)
    node.rotation.set(...object.rotation)
    node.scale.fromArray(object.scale)
    parent.add(build(objects, object.id, node))
  }
  return parent
}

/** The scene as one drawing, for a picture. */
export const sceneFrom = (objects: SceneObject[]): Object3D => build(objects)

/** The space everything takes up, to find a free spot next to it. */
export const boundsOf = (objects: SceneObject[]): Box3 => new Box3().setFromObject(build(objects))

export interface ModelStats {
  /** Width, depth and height in millimetres. */
  size: [width: number, depth: number, height: number]
  triangles: number
  shapes: number
}

const trianglesIn = (geometry: BufferGeometry): number =>
  (geometry.index?.count ?? geometry.getAttribute('position').count) / 3

export function measure(objects: SceneObject[]): ModelStats {
  const bodies = objects.filter(({ kind }) => isSolid(kind)).map(geometryOf)
  const triangles = bodies.reduce((sum, geometry) => sum + (geometry ? trianglesIn(geometry) : 0), 0)
  // Going through every point is exact for turned objects, and too slow for large models.
  const size = new Box3().setFromObject(build(objects), triangles < 200_000).getSize(new Vector3())
  return { size: [size.x, size.z, size.y], triangles, shapes: bodies.length }
}

/** OBJ and PLY have no materials here, but every point can carry a colour. */
function colourPoints(root: Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return
    const geometry: BufferGeometry = node.geometry.clone()
    const own = node.material.vertexColors ? geometry.getAttribute('color') : undefined
    const count = geometry.getAttribute('position').count
    const values = new Float32Array(count * 3)
    const color = new Color()
    for (let index = 0; index < count; index++) {
      if (own) color.setRGB(own.getX(index), own.getY(index), own.getZ(index)).multiply(node.material.color)
      else color.copy(node.material.color)
      color.toArray(values, index * 3)
    }
    geometry.setAttribute('color', new BufferAttribute(values, 3))
    node.geometry = geometry
  })
}

/** Opens every imported model that is part of the scene. Fails rather than leaving one out. */
async function openModels(objects: SceneObject[]): Promise<void> {
  for (const { name, source } of objects) {
    if (!source) continue
    const model = await useAssets.getState().ensure(source.asset)
    if (!model?.meshes[source.mesh]) throw new ModelError(`${name} can’t be opened. Import it again, or delete it here first.`)
  }
}

export async function exportModel(objects: SceneObject[], format: AssetFormat): Promise<Blob> {
  await openModels(objects)
  const group = build(objects)
  if (format === 'glb' || format === 'gltf') group.scale.setScalar(0.001) // glTF counts in metres
  if (format === 'stl') group.rotation.x = Math.PI / 2 // slicers expect Z up
  if (format === 'obj' || format === 'ply') colourPoints(group)
  group.updateMatrixWorld(true)

  switch (format) {
    case 'stl': {
      const data = new STLExporter().parse(group, { binary: true })
      return new Blob([data as DataView<ArrayBuffer>], { type: 'model/stl' })
    }
    case 'glb': {
      const data = await new GLTFExporter().parseAsync(group, { binary: true })
      return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' })
    }
    case 'gltf': {
      // Textures and points are inside the text, so it stays a single file.
      const data = await new GLTFExporter().parseAsync(group, { binary: false })
      return new Blob([JSON.stringify(data)], { type: 'model/gltf+json' })
    }
    case 'obj':
      return new Blob([new OBJExporter().parse(group)], { type: 'model/obj' })
    case 'ply': {
      const data = new PLYExporter().parse(group, () => undefined, { binary: true, littleEndian: true })
      if (!data) throw new Error('The model has no points')
      return new Blob([data as ArrayBuffer], { type: 'model/ply' })
    }
  }
}
