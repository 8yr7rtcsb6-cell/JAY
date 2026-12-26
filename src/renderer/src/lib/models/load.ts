import { Group, LoadingManager, Mesh, Texture, type Material } from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { extensionOf, isRemote, referencesOf, tidyPath, type AssetFile, type AssetFormat } from '@shared/assets'
import { plainMaterial, readMaterials } from './materials'
import type { Model } from './model'
import { normalise } from './normalise'

const PICTURES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

const textOf = ({ bytes }: AssetFile): string => new TextDecoder().decode(bytes)
const typeOf = (path: string): string => PICTURES[extensionOf(path)] ?? 'application/octet-stream'

async function loadGltf(model: AssetFile, files: AssetFile[]): Promise<Group> {
  const urls = new Map(files.map(({ path, bytes }) => [path, URL.createObjectURL(new Blob([bytes], { type: typeOf(path) }))]))
  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    if (/^(?:data|blob):/.test(url)) return url
    // Anything that didn't come with the model stays out, so nothing is ever fetched from elsewhere.
    return (isRemote(url) ? undefined : urls.get(tidyPath(url))) ?? 'data:,'
  })
  try {
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
    const text = extensionOf(model.path) === 'gltf'
    const { scene } = await loader.parseAsync(text ? textOf(model) : model.bytes.slice().buffer, '')
    return scene
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url)
  }
}

async function loadObj(model: AssetFile, files: AssetFile[]): Promise<Group> {
  const text = textOf(model)
  const find = (path: string): AssetFile | undefined => files.find((file) => file.path === tidyPath(path))
  const textures = new Map<string, Promise<Texture | null>>()
  const load = (path: string): Promise<Texture | null> => {
    const file = find(path)
    const type = PICTURES[extensionOf(path)]
    if (!file || !type) return Promise.resolve(null)
    const known = textures.get(file.path)
    if (known) return known
    const texture = createImageBitmap(new Blob([file.bytes], { type }), { imageOrientation: 'flipY' }).then((picture) => {
      const made = new Texture(picture)
      made.flipY = false // the picture is upside down already
      return made
    })
    textures.set(file.path, texture)
    return texture
  }
  const materials = new Map<string, Material>()
  for (const name of referencesOf(model.path, text)) {
    const file = find(name)
    if (file) for (const [key, material] of await readMaterials(textOf(file), load)) materials.set(key, material)
  }
  const stated = new Set(materials.values())
  // The same name must give the same material, also when the file with materials is missing.
  const create = (name: string): Material => {
    const material = materials.get(name) ?? Object.assign(plainMaterial(false), { name })
    materials.set(name, material)
    return material
  }
  const loader = new OBJLoader()
  loader.setMaterials({ preload: () => undefined, create } as unknown as Parameters<typeof loader.setMaterials>[0])
  const group = loader.parse(text)
  // Some programs give every point a colour. It counts where no material says something else.
  const painted = plainMaterial(true)
  group.traverse((node) => {
    if (!(node instanceof Mesh) || !node.geometry.hasAttribute('color')) return
    const pick = (material: Material): Material => (stated.has(material) ? material : painted)
    node.material = Array.isArray(node.material) ? node.material.map(pick) : pick(node.material)
  })
  return group
}

/** Opens the files of an asset. The main process has checked their structure before. */
export async function loadModel(name: string, format: AssetFormat, files: AssetFile[]): Promise<Model> {
  const [model] = files
  if (!model) throw new Error('An asset without files')
  switch (format) {
    case 'glb':
    case 'gltf':
      return normalise(await loadGltf(model, files), name)
    case 'obj':
      return normalise(await loadObj(model, files), name)
    case 'stl':
    case 'ply': {
      const loader = format === 'stl' ? new STLLoader() : new PLYLoader()
      const geometry = loader.parse(model.bytes.slice().buffer)
      const mesh = new Mesh(geometry, plainMaterial(geometry.hasAttribute('color')))
      return normalise(new Group().add(mesh), name)
    }
  }
}
