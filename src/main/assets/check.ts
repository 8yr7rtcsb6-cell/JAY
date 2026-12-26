import { ASSET_LIMITS, extensionOf, isRemote, referencesOf, tidyPath, type AssetFile, type AssetFormat } from '@shared/assets'
import { isRecord } from '../services/guards'

/**
 * Looks at the structure of a model before anything opens it. A file can claim a billion corners
 * or point outside of itself, so every count is compared with the bytes that are really there.
 */

/** Its message is shown to the user. */
export class AssetError extends Error {}
const refuse = (message: string): never => {
  throw new AssetError(message)
}

const MILLIONS = ASSET_LIMITS.triangles / 1_000_000
const TOO_DETAILED = `This model has more than ${MILLIONS} million triangles. Simplify it first, for example in Blender.`
const CUT_OFF = 'This file is damaged or incomplete. Parts of the model are missing.'

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const startOf = (bytes: Uint8Array, length = 512): string => new TextDecoder('latin1').decode(bytes.subarray(0, length))

function checkStl(bytes: Uint8Array): void {
  const count = bytes.length >= 84 ? viewOf(bytes).getUint32(80, true) : 0
  // Some binary files start with "solid" too, so the length decides.
  if (count > 0 && 84 + count * 50 === bytes.length) {
    if (count > ASSET_LIMITS.triangles) refuse(TOO_DETAILED)
    return
  }
  if (/^\s*solid/i.test(startOf(bytes))) {
    const text = textOf(bytes)
    const facets = text.match(/\bendfacet\b/gi)?.length ?? 0
    if (facets === 0) refuse('This STL file has no triangles in it.')
    if (!/\bendsolid\b/i.test(text)) refuse(CUT_OFF)
    if (facets > ASSET_LIMITS.triangles) refuse(TOO_DETAILED)
    return
  }
  if (bytes.length < 84) refuse('This isn’t an STL file.')
  if (count === 0) refuse('This STL file has no triangles in it.')
  if (84 + count * 50 > bytes.length) refuse(CUT_OFF)
  if (count > ASSET_LIMITS.triangles) refuse(TOO_DETAILED)
}

const PLY_SIZES: Record<string, number> = {
  char: 1, uchar: 1, int8: 1, uint8: 1,
  short: 2, ushort: 2, int16: 2, uint16: 2,
  int: 4, uint: 4, float: 4, int32: 4, uint32: 4, float32: 4,
  double: 8, float64: 8
}

function checkPly(bytes: Uint8Array): void {
  const start = startOf(bytes, 65536)
  if (!/^ply\s/.test(start)) refuse('This isn’t a PLY file.')
  const end = /end_header\r?\n/.exec(start)
  if (!end) return refuse(CUT_OFF)
  const header = start.slice(0, end.index)
  const format = /^format\s+(\S+)/m.exec(header)?.[1]
  if (!format || !['ascii', 'binary_little_endian', 'binary_big_endian'].includes(format)) {
    refuse('This PLY file uses a format JAY doesn’t know.')
  }

  const elements: { name: string; count: number; size: number }[] = []
  for (const line of header.split(/\r?\n/)) {
    const words = line.trim().split(/\s+/)
    if (words[0] === 'element') elements.push({ name: words[1] ?? '', count: Number(words[2]), size: 0 })
    const current = elements.at(-1)
    if (words[0] !== 'property' || !current) continue
    // A list takes at least the number that says how long it is.
    const size = PLY_SIZES[(words[1] === 'list' ? words[2] : words[1]) ?? '']
    if (!size) return refuse('This PLY file uses a kind of number JAY doesn’t know.')
    current.size += size
  }
  if (elements.some(({ count }) => !Number.isInteger(count) || count < 0)) refuse(CUT_OFF)
  const count = (name: string): number => elements.find((element) => element.name === name)?.count ?? 0
  if (count('vertex') === 0) refuse('This PLY file has no points in it.')
  if (count('face') === 0) refuse('This PLY file is a cloud of points without surfaces. JAY needs a mesh.')
  if (count('face') > ASSET_LIMITS.triangles || count('vertex') > ASSET_LIMITS.triangles * 3) refuse(TOO_DETAILED)
  const least = elements.reduce((sum, { count: many, size }) => sum + many * (format === 'ascii' ? 2 : size), 0)
  if (end.index + end[0].length + least > bytes.length + 1) refuse(CUT_OFF)
}

function checkObj(bytes: Uint8Array): void {
  if (bytes.subarray(0, 4096).includes(0)) refuse('This isn’t an OBJ file.')
  const text = textOf(bytes)
  const faces = text.match(/^\s*f\s/gm)?.length ?? 0
  if (!/^\s*v\s/m.test(text) || faces === 0) refuse('This OBJ file has no surfaces in it.')
  if (faces > ASSET_LIMITS.triangles) refuse(TOO_DETAILED)
}

/** Draco and KTX2 need large extra decoders. three.js knows the others, or JAY adds them. */
const READABLE = new Set([
  'EXT_mesh_gpu_instancing', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'EXT_texture_webp', 'KHR_lights_punctual', 'KHR_materials_anisotropy',
  'KHR_materials_clearcoat', 'KHR_materials_dispersion', 'KHR_materials_emissive_strength', 'KHR_materials_ior',
  'KHR_materials_iridescence', 'KHR_materials_sheen', 'KHR_materials_specular', 'KHR_materials_transmission',
  'KHR_materials_unlit', 'KHR_materials_volume', 'KHR_mesh_quantization', 'KHR_texture_transform'
])
const COMPRESSIONS: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco compression',
  KHR_texture_basisu: 'KTX2 textures'
}
const COMPONENT_SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }

const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])
/** Counts and offsets. Anything else would let a file read outside of its own data. */
function whole(value: unknown, usual?: number): number {
  if (value === undefined && usual !== undefined) return usual
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : refuse(CUT_OFF)
}

/** A part that contains itself would be opened forever. */
function checkNodes(nodes: Record<string, unknown>[]): void {
  const parents = new Map<number, number>()
  for (const [index, node] of nodes.entries()) {
    for (const child of Array.isArray(node['children']) ? (node['children'] as unknown[]) : []) {
      const id = whole(child)
      if (id >= nodes.length || parents.has(id)) refuse('The parts of this model are tangled up in each other.')
      parents.set(id, index)
    }
  }
  for (const start of parents.keys()) {
    let current: number | undefined = start
    for (let steps = 0; current !== undefined; steps++) {
      if (steps > nodes.length) refuse('The parts of this model are tangled up in each other.')
      current = parents.get(current)
    }
  }
}

const dataUri = (uri: string): Uint8Array | null => {
  const match = /^data:[^,]*?(;base64)?,/i.exec(uri)
  if (!match) return null
  const rest = uri.slice(match[0].length)
  return match[1] ? Buffer.from(rest, 'base64') : Buffer.from(decodeURIComponent(rest))
}

function checkGltf(text: string, find: (uri: string) => Uint8Array | undefined, inside?: Uint8Array): string[] {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return refuse(CUT_OFF)
  }
  if (!isRecord(json) || !isRecord(json['asset'])) return refuse('This isn’t a glTF model.')
  if (!String(json['asset']['version']).startsWith('2.')) refuse('This is an old glTF version. JAY reads glTF 2.')

  for (const name of Array.isArray(json['extensionsRequired']) ? json['extensionsRequired'] : []) {
    if (typeof name !== 'string' || READABLE.has(name)) continue
    refuse(`This model needs ${COMPRESSIONS[name] ?? name}, which JAY can’t read. Export it again without that.`)
  }

  const buffers = listOf(json['buffers']).map((buffer, index) => {
    const { uri } = buffer
    const length = whole(buffer['byteLength'])
    // Compressed models may describe a buffer that nobody needs, just to say how large it would be.
    const isSpare = isRecord(buffer['extensions']) && Object.values(buffer['extensions']).some((entry) => isRecord(entry) && entry['fallback'] === true)
    if (isSpare) return { length, bytes: null }
    const bytes = typeof uri !== 'string' ? (index === 0 ? inside : undefined) : (dataUri(uri) ?? find(uri))
    if (!bytes) return refuse(typeof uri === 'string' ? `The file ${tidyPath(uri)} is missing. Add it together with the model.` : CUT_OFF)
    if (length > bytes.length) refuse(CUT_OFF)
    return { length, bytes }
  })

  const views = listOf(json['bufferViews']).map((view) => {
    const buffer = buffers[whole(view['buffer'])]
    const start = whole(view['byteOffset'], 0)
    const length = whole(view['byteLength'])
    if (!buffer || start + length > buffer.length) return refuse(CUT_OFF)
    return { length, stride: whole(view['byteStride'], 0), bytes: buffer.bytes?.subarray(start, start + length) }
  })

  let numbers = 0
  const accessors = listOf(json['accessors']).map((accessor) => {
    const count = whole(accessor['count'])
    const parts = COMPONENTS[String(accessor['type'])] ?? refuse(CUT_OFF)
    const size = parts * (COMPONENT_SIZES[Number(accessor['componentType'])] ?? refuse(CUT_OFF))
    // Without data it stands for zeros, which cost the file nothing and the memory everything.
    numbers += count * parts
    if (accessor['bufferView'] !== undefined && count > 0) {
      const view = views[whole(accessor['bufferView'])]
      if (!view) return refuse(CUT_OFF)
      if (whole(accessor['byteOffset'], 0) + (count - 1) * (view.stride || size) + size > view.length) refuse(CUT_OFF)
    }
    return count
  })
  if (numbers > ASSET_LIMITS.triangles * 40) refuse(TOO_DETAILED)

  const triangles = listOf(json['meshes']).map((mesh) =>
    listOf(mesh['primitives']).reduce((sum, { mode = 4, indices, attributes }) => {
      if (mode !== 4 && mode !== 5 && mode !== 6) return sum
      const source = indices ?? (isRecord(attributes) ? attributes['POSITION'] : undefined)
      const corners = source === undefined ? 0 : (accessors[whole(source)] ?? refuse(CUT_OFF))
      return sum + (mode === 4 ? corners / 3 : Math.max(0, corners - 2))
    }, 0)
  )
  const nodes = listOf(json['nodes'])
  // A mesh counts as often as it is used.
  const total = nodes.reduce((sum, { mesh }) => sum + (mesh === undefined ? 0 : (triangles[whole(mesh)] ?? 0)), 0)
  if (total === 0) refuse('This model has no surfaces in it.')
  if (total > ASSET_LIMITS.triangles) refuse(TOO_DETAILED)
  checkNodes(nodes)

  const warnings: string[] = []
  for (const { uri, bufferView } of listOf(json['images'])) {
    const bytes = typeof uri === 'string' ? (dataUri(uri) ?? find(uri)) : views[whole(bufferView)]?.bytes
    if (bytes) checkPicture(bytes)
    else warnings.push(`The texture ${typeof uri === 'string' ? tidyPath(uri) : ''} is missing.`)
  }
  if (listOf(json['animations']).length > 0) warnings.push('It has animations. JAY shows the model standing still.')
  if (listOf(json['cameras']).length > 0) warnings.push('Cameras in the file were left out.')
  return warnings
}

function checkGlb(bytes: Uint8Array): string[] {
  const view = viewOf(bytes)
  if (bytes.length < 20 || view.getUint32(0, true) !== 0x46546c67) refuse('This isn’t a GLB file.')
  if (view.getUint32(4, true) !== 2) refuse('This is an old GLB version. JAY reads version 2.')
  if (view.getUint32(8, true) > bytes.length) refuse(CUT_OFF)
  const length = view.getUint32(12, true)
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + length > bytes.length) refuse(CUT_OFF)
  const next = 20 + length
  let inside: Uint8Array | undefined
  if (next + 8 <= bytes.length && view.getUint32(next + 4, true) === 0x004e4942) {
    const size = view.getUint32(next, true)
    if (next + 8 + size > bytes.length) refuse(CUT_OFF)
    inside = bytes.subarray(next + 8, next + 8 + size)
  }
  return checkGltf(textOf(bytes.subarray(20, next)), () => undefined, inside)
}

/** Width and height from the first bytes of a PNG, JPEG or WebP. Null for anything else. */
export function pictureSize(bytes: Uint8Array): [width: number, height: number] | null {
  const view = viewOf(bytes)
  if (bytes.length < 30) return null
  if (view.getUint32(0) === 0x89504e47) return [view.getUint32(16), view.getUint32(20)]
  if (view.getUint16(0) === 0xffd8) {
    let at = 2
    while (at + 9 < bytes.length) {
      const marker = view.getUint16(at)
      if (marker < 0xff01) return null
      const isSize = marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)
      if (isSize) return [view.getUint16(at + 7), view.getUint16(at + 5)]
      at += marker === 0xffff ? 1 : 2 + view.getUint16(at + 2)
    }
    return null
  }
  if (startOf(bytes, 4) !== 'RIFF' || startOf(bytes.subarray(8), 4) !== 'WEBP') return null
  const low = (at: number): number => view.getUint16(at, true)
  switch (startOf(bytes.subarray(12), 4)) {
    case 'VP8 ':
      return [low(26) & 0x3fff, low(28) & 0x3fff]
    case 'VP8L': {
      const bits = view.getUint32(21, true)
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]
    }
    case 'VP8X':
      return [(low(24) | ((bytes[26] ?? 0) << 16)) + 1, (low(27) | ((bytes[29] ?? 0) << 16)) + 1]
    default:
      return null
  }
}

function checkPicture(bytes: Uint8Array): void {
  const size = pictureSize(bytes)
  if (!size) return refuse('A texture in this model isn’t a PNG, JPEG or WebP picture.')
  if (Math.max(...size) > ASSET_LIMITS.texture) {
    refuse(`A texture in this model is larger than ${ASSET_LIMITS.texture} pixels. Make it smaller first.`)
  }
}

const PICTURES = ['png', 'jpg', 'jpeg', 'webp']

/** Refuses with an `AssetError`, or returns what will be missing from the model. */
export function checkAsset(format: AssetFormat, files: AssetFile[]): string[] {
  const [model, ...others] = files
  if (!model || model.bytes.length === 0) return refuse('This file is empty.')
  if (files.length > ASSET_LIMITS.files) refuse(`This model consists of more than ${ASSET_LIMITS.files} files.`)
  if (files.reduce((sum, { bytes }) => sum + bytes.length, 0) > ASSET_LIMITS.bytes) {
    refuse(`This model is larger than ${ASSET_LIMITS.bytes / 1024 / 1024} MB.`)
  }

  const find = (uri: string): Uint8Array | undefined => others.find(({ path }) => path === tidyPath(uri))?.bytes
  switch (format) {
    case 'stl':
      checkStl(model.bytes)
      return []
    case 'ply':
      checkPly(model.bytes)
      return []
    case 'glb':
      return checkGlb(model.bytes)
    case 'gltf': {
      const text = textOf(model.bytes)
      const warnings = checkGltf(text, find)
      const remote = referencesOf(model.path, text).filter(isRemote)
      return remote.length > 0 ? [...warnings, 'Textures on the internet were left out. JAY never downloads them.'] : warnings
    }
    case 'obj': {
      checkObj(model.bytes)
      const warnings: string[] = []
      for (const name of referencesOf(model.path, textOf(model.bytes))) {
        const materials = find(name)
        if (!materials) {
          warnings.push(`The material file ${tidyPath(name)} is missing, so its colours are too.`)
          continue
        }
        for (const texture of referencesOf('x.mtl', textOf(materials))) {
          const bytes = find(texture)
          if (!PICTURES.includes(extensionOf(texture))) warnings.push(`The texture ${tidyPath(texture)} isn’t a PNG, JPEG or WebP picture.`)
          else if (bytes) checkPicture(bytes)
          else warnings.push(`The texture ${tidyPath(texture)} is missing.`)
        }
      }
      return warnings
    }
  }
}
