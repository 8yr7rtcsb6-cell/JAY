import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  Mesh,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
  type Object3D
} from 'three'
import type { Asset } from '@shared/assets'
import type { Model } from './model'
import { trustShaders } from '@/lib/webgl'

const SIZE = { width: 288, height: 216 }

/** The whole model as one drawing, with Y up and its middle at the origin. */
export function assemble(model: Model, up: Asset['up']): Object3D {
  const nodes = model.parts.map(({ mesh, matrix }) => {
    const body = mesh === null ? undefined : model.meshes[mesh]
    const node = body ? new Mesh(body.geometry, body.material) : new Group()
    matrix.decompose(node.position, node.quaternion, node.scale)
    return node
  })
  const inside = new Group()
  for (const [index, { parent }] of model.parts.entries()) {
    const node = nodes[index]
    if (node) (parent === null ? inside : (nodes[parent] ?? inside)).add(node)
  }
  inside.position.copy(model.box.getCenter(new Vector3())).negate()
  const outside = new Group().add(inside)
  if (up === 'z') outside.rotation.x = -Math.PI / 2
  outside.updateMatrixWorld(true)
  return outside
}

export const lights = (): Object3D => {
  const sun = new DirectionalLight('#ffffff', 2.6)
  sun.position.set(2, 3, 2.5)
  const back = new DirectionalLight('#8fb7ff', 1)
  back.position.set(-3, 1, -2)
  return new Group().add(new AmbientLight('#ffffff', 1.3), sun, back)
}

/** Far enough away to see all of it. */
export function lookAt(camera: PerspectiveCamera, { box }: Pick<Model, 'box'>): number {
  const { radius } = box.getBoundingSphere(new Sphere())
  const distance = (radius * 1.08) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect)
  camera.near = distance / 100
  camera.far = distance * 10
  camera.position.set(0.62, 0.45, 0.85).setLength(distance)
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
  return distance
}

export const takePreview = (model: Model, up: Asset['up']): Promise<Uint8Array<ArrayBuffer>> => drawPicture(assemble(model, up), null, SIZE, 'image/png', model.box)

/**
 * A small picture for the library. It uses a drawing surface of its own, and gives it back.
 * `box` is the space the drawing takes up. Null when its middle is at the origin already.
 */
export async function drawPicture(
  node: Object3D, box: Box3 | null, size: { width: number; height: number }, type: 'image/png' | 'image/webp', around = box
): Promise<Uint8Array<ArrayBuffer>> {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  trustShaders(renderer)
  try {
    renderer.toneMapping = NeutralToneMapping
    renderer.setSize(size.width, size.height, false)
    const camera = new PerspectiveCamera(35, size.width / size.height)
    lookAt(camera, { box: around ?? new Box3().setFromObject(node) })
    const place = new Group().add(node)
    if (box) place.position.copy(box.getCenter(new Vector3())).negate()
    renderer.render(new Scene().add(place, lights()), camera)
    const picture = await new Promise<Blob | null>((resolve) => renderer.domElement.toBlob(resolve, type, 0.85))
    if (!picture) throw new Error('The preview could not be drawn')
    return new Uint8Array(await picture.arrayBuffer())
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
