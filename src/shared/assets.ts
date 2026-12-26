import type { Vec3 } from './scene'

export const ASSET_FORMATS = ['stl', 'obj', 'glb', 'gltf', 'ply'] as const
export type AssetFormat = (typeof ASSET_FORMATS)[number]

/** glTF is always metres. The other formats don't say, so the user can. */
export const UNITS = { mm: 1, cm: 10, in: 25.4, m: 1000 } as const
export type Unit = keyof typeof UNITS

/** What JAY takes in. More would freeze the workspace or fill the memory. */
export const ASSET_LIMITS = {
  bytes: 200 * 1024 * 1024,
  files: 100,
  triangles: 2_000_000,
  /** Pixels along the side of a texture. */
  texture: 8192
}

/** One file of an asset: the model itself, or a texture or buffer it refers to. */
export interface AssetFile {
  /** As the model refers to it, for example `textures/wood.png`. */
  path: string
  bytes: Uint8Array<ArrayBuffer>
}

export interface AssetStats {
  /** Width, height and depth as the file has them, before units and turning. */
  size: Vec3
  triangles: number
  /** Separate bodies that can be moved on their own. */
  parts: number
  textures: number
}

/** A model JAY made itself. A CAD design can still be changed, the model is only a picture of it. */
export type Made = { by: 'cad'; design: string } | { by: 'blender' }

export interface Asset {
  id: string
  name: string
  format: AssetFormat
  /** Empty for none. */
  folder: string
  addedAt: number
  /** The original files, as JAY keeps them. */
  files: { path: string; size: number; sha256: string }[]
  unit: Unit
  /** The axis that points up in the file. */
  up: 'y' | 'z'
  stats: AssetStats
  /** What couldn't be taken over. */
  warnings: string[]
  /** A small picture as a data URL. */
  preview: string
  made?: Made
  /** Deleted, but an older version or something in the bin still needs its files. */
  retired?: true
}

export interface AssetLibrary {
  assets: Asset[]
  folders: string[]
}

export interface AssetUpload {
  name: string
  format: AssetFormat
  /** The model comes first. */
  files: AssetFile[]
  made?: Made
}

/** What an import is before it was opened: the files passed the first checks and are stored. */
export interface AssetReceipt {
  id: string
  warnings: string[]
  /** Set when the same files are in the library already. */
  known: boolean
}

/** Electron wraps errors in text of its own, so a refusal travels as an answer. */
export type AssetReply<T> = { ok: true; value: T } | { ok: false; message: string }

export interface AssetDetails {
  id: string
  stats: AssetStats
  warnings: string[]
  /** PNG. */
  preview: Uint8Array<ArrayBuffer>
}

export interface AssetChange {
  id: string
  name?: string
  folder?: string
  unit?: Unit
  up?: 'y' | 'z'
  /** A new small picture, as PNG. */
  preview?: Uint8Array<ArrayBuffer>
}

export const extensionOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

export function formatOf(name: string): AssetFormat | null {
  const extension = extensionOf(name)
  return ASSET_FORMATS.find((format) => format === extension) ?? null
}

/**
 * The one spelling JAY uses for a reference inside a model. It can't leave the asset's folder:
 * `..`, drives and leading slashes are dropped.
 */
export function tidyPath(reference: string): string {
  let text = reference.trim()
  try {
    text = decodeURIComponent(text)
  } catch {
    // A plain name with a percent sign in it.
  }
  return text
    .replace(/\\/g, '/')
    .replace(/^[a-z]:\//i, '')
    .split('/')
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .join('/')
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isInside = (uri: string): boolean => uri.startsWith('data:')
export const isRemote = (uri: string): boolean => !isInside(uri) && /^[a-z][a-z0-9+.-]+:|^\/\//i.test(uri)

/** The last word of a line may be a file name with spaces in it, after options such as `-bm 0.5`. */
export function textureName(value: string): string {
  return value.replace(/^(?:-(?:blendu|blendv|cc|clamp|imfchan|type|bm|boost|texres)\s+\S+\s+|-(?:mm)\s+\S+\s+\S+\s+|-[ost](?:\s+-?[\d.]+){1,3}\s+)+/i, '').trim()
}

/** Files a model or material file asks for, leaving out what it carries inside. */
export function referencesOf(name: string, text: string): string[] {
  const found: string[] = []
  const extension = extensionOf(name)
  if (extension === 'gltf') {
    const json: unknown = JSON.parse(text)
    if (!isRecord(json)) return []
    for (const list of [json['buffers'], json['images']]) {
      if (!Array.isArray(list)) continue
      for (const entry of list) if (isRecord(entry) && typeof entry['uri'] === 'string') found.push(entry['uri'])
    }
  } else if (extension === 'obj') {
    for (const [, value = ''] of text.matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)) found.push(value)
  } else if (extension === 'mtl') {
    for (const [, value = ''] of text.matchAll(/^\s*(?:map_\w+|bump|norm|disp)\s+(.+?)\s*$/gim)) {
      found.push(textureName(value))
    }
  }
  return [...new Set(found.filter((uri) => uri && !isInside(uri)))]
}
