import {
  Color,
  DoubleSide,
  MeshBasicMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type Material as ThreeMaterial
} from 'three'
import { textureName } from '@shared/assets'
import type { Material } from '@shared/scene'

/** For files that say nothing about colour. */
export const PLAIN_COLOR = '#b9c8dd'

export const plainMaterial = (vertexColors: boolean): MeshStandardMaterial =>
  new MeshStandardMaterial({
    color: vertexColors ? '#ffffff' : PLAIN_COLOR,
    roughness: 0.5,
    metalness: 0,
    vertexColors,
    // Files from scanners and CAD often have some sides facing the wrong way.
    side: DoubleSide
  })

/** The workspace lights everything the same physical way, so other materials are translated. */
export function toStandard(material: ThreeMaterial, vertexColors: boolean): MeshStandardMaterial {
  if (material instanceof MeshStandardMaterial) return material
  const standard = plainMaterial(vertexColors)
  standard.name = material.name
  if (material instanceof MeshBasicMaterial || material instanceof MeshPhongMaterial) {
    standard.color.copy(material.color)
    standard.map = material.map
    standard.roughness = material instanceof MeshBasicMaterial ? 1 : 0.5
  }
  standard.opacity = material.opacity
  standard.transparent = material.transparent
  standard.alphaTest = material.alphaTest
  standard.side = material.side
  return standard
}

/** What the material panel can show and change. Textures and the rest stay with the asset. */
export const fieldsOf = (material: MeshStandardMaterial): Material => ({
  color: `#${material.color.getHexString()}`,
  opacity: material.opacity,
  roughness: material.roughness,
  metalness: material.metalness,
  wireframe: material.wireframe
})

/** The model's own material with the object's changes on top. A colour tints a texture. */
export function dress(original: MeshStandardMaterial, fields: Material): MeshStandardMaterial {
  const material = original.clone()
  // The colour in the file can be finer than a hex code, so only a real change replaces it.
  if (fieldsOf(original).color !== fields.color) material.color.set(fields.color)
  material.opacity = fields.opacity
  material.roughness = fields.roughness
  material.metalness = fields.metalness
  material.wireframe = fields.wireframe
  material.transparent = original.transparent || fields.opacity < 1
  material.depthWrite = original.depthWrite && fields.opacity >= 1
  return material
}

/** Reads the materials of an OBJ model, including the newer entries for roughness and metal. */
export async function readMaterials(
  text: string,
  load: (path: string) => Promise<Texture | null>
): Promise<Map<string, MeshStandardMaterial>> {
  const materials = new Map<string, MeshStandardMaterial>()
  let current: MeshStandardMaterial | null = null

  const texture = async (value: string, isColor: boolean): Promise<Texture | null> => {
    const loaded = await load(textureName(value))
    if (!loaded) return null
    loaded.wrapS = loaded.wrapT = RepeatWrapping
    if (isColor) loaded.colorSpace = SRGBColorSpace
    loaded.needsUpdate = true
    return loaded
  }
  const color = (value: string): Color => {
    const [red = 0, green = red, blue = red] = value.split(/\s+/).map(Number)
    return new Color().setRGB(red, green, blue, SRGBColorSpace)
  }

  for (const line of text.split(/\r?\n/)) {
    const [, key = '', value = ''] = /^\s*(\S+)\s+(.+?)\s*$/.exec(line) ?? []
    if (key.toLowerCase() === 'newmtl') {
      current = plainMaterial(false)
      current.name = value
      materials.set(value, current)
      continue
    }
    if (!current || !value) continue
    const amount = Math.min(1, Math.max(0, Number.parseFloat(value) || 0))
    switch (key.toLowerCase()) {
      case 'kd':
        current.color.copy(color(value))
        break
      case 'ke':
        current.emissive.copy(color(value))
        break
      case 'ns':
        // From the width of a highlight to how rough the surface is.
        current.roughness = Math.sqrt(2 / (Math.max(0, Number.parseFloat(value) || 0) + 2))
        break
      case 'pr':
        current.roughness = amount
        break
      case 'pm':
        current.metalness = amount
        break
      case 'd':
      case 'tr':
        current.opacity = key.toLowerCase() === 'd' ? amount : 1 - amount
        current.transparent = current.opacity < 1
        break
      case 'map_kd':
        current.map = await texture(value, true)
        break
      case 'map_ke':
        current.emissiveMap = await texture(value, true)
        break
      case 'norm':
        current.normalMap = await texture(value, false)
        break
      case 'bump':
      case 'map_bump':
        current.bumpMap = await texture(value, false)
        break
    }
  }
  return materials
}

/** Every texture a material uses. */
export const texturesOf = (material: ThreeMaterial): Texture[] =>
  Object.values(material).filter((value): value is Texture => value instanceof Texture)
