import {
  ASSET_FORMATS,
  ASSET_LIMITS,
  formatOf,
  tidyPath,
  UNITS,
  type Asset,
  type AssetChange,
  type AssetDetails,
  type AssetFile,
  type AssetStats,
  type AssetUpload,
  type Made,
  type Unit
} from '@shared/assets'
import type { Vec3 } from '@shared/scene'
import { isRecord } from '../services/guards'

const NAME_LENGTH = 80
const MOST_FOLDERS = 200
const PREVIEW_BYTES = 1_000_000

function fail(what: string): never {
  throw new TypeError(`Invalid ${what}`)
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
const isUnit = (value: unknown): value is Unit => typeof value === 'string' && Object.hasOwn(UNITS, value)
const isUp = (value: unknown): value is Asset['up'] => value === 'y' || value === 'z'
const nameOf = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, NAME_LENGTH) : '')
const texts = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string').map((entry) => entry.slice(0, 300)).slice(0, 50)
    : []

/** A path that stays inside the asset's folder on every system. */
export function isSafePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length > 0 &&
    path.length <= 200 &&
    path === tidyPath(encodeURI(path).replace(/#/g, '%23').replace(/\?/g, '%3F')) &&
    path.split('/').every((part) => !/[<>:"|?*\u0000-\u001f]|[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
  )
}

function parseStats(value: unknown): AssetStats | null {
  if (!isRecord(value) || !Array.isArray(value['size'])) return null
  const { size, triangles, parts, textures } = value
  if (size.length !== 3 || !size.every((side) => Number.isFinite(side) && Number(side) >= 0)) return null
  if (!isCount(triangles) || !isCount(parts) || !isCount(textures)) return null
  return { size: size as Vec3, triangles, parts, textures }
}

/** Left out when it isn't known, so the model counts as an ordinary one. */
function parseMade(value: unknown): { made?: Made } {
  if (!isRecord(value)) return {}
  if (value['by'] === 'blender') return { made: { by: 'blender' } }
  const { design } = value
  return value['by'] === 'cad' && isId(design) ? { made: { by: 'cad', design } } : {}
}

/** An entry of the saved index. */
export function parseAsset(value: unknown): Asset | null {
  if (!isRecord(value)) return null
  const { id, addedAt, unit, up, preview } = value
  const name = nameOf(value['name'])
  const format = ASSET_FORMATS.find((entry) => entry === value['format'])
  const stats = parseStats(value['stats'])
  const files = Array.isArray(value['files'])
    ? value['files'].flatMap((file) => {
        if (!isRecord(file) || !isSafePath(file['path']) || !isCount(file['size'])) return []
        return typeof file['sha256'] === 'string' ? [{ path: file['path'], size: file['size'], sha256: file['sha256'] }] : []
      })
    : []
  if (!isId(id) || !name || !format || !stats || files.length === 0) return null
  return {
    id,
    name,
    format,
    folder: nameOf(value['folder']),
    addedAt: isCount(addedAt) ? addedAt : 0,
    files,
    unit: isUnit(unit) ? unit : 'mm',
    up: isUp(up) ? up : 'y',
    stats,
    warnings: texts(value['warnings']),
    preview: typeof preview === 'string' && preview.startsWith('data:image/png;base64,') ? preview : '',
    ...parseMade(value['made']),
    ...(value['retired'] === true ? { retired: true as const } : {})
  }
}

export function parseFolders(value: unknown): string[] {
  const names = Array.isArray(value) ? value.map(nameOf).filter(Boolean) : []
  return [...new Set(names)].slice(0, MOST_FOLDERS)
}

export const parseAssetId = (value: unknown): string => (isId(value) ? value : fail('asset id'))

/** From here on, input that the window sends. */
export function parseAssetUpload(value: unknown): AssetUpload {
  if (!isRecord(value) || !Array.isArray(value['files'])) return fail('import')
  if (value['files'].length > ASSET_LIMITS.files) return fail('import')
  const files = value['files'].map((file): AssetFile => {
    if (!isRecord(file) || !(file['bytes'] instanceof Uint8Array)) return fail('import')
    if (!isSafePath(file['path'])) return fail('file name')
    return { path: file['path'], bytes: file['bytes'] as Uint8Array<ArrayBuffer> }
  })
  // Two names that only differ in case are one file on Windows and macOS.
  if (new Set(files.map(({ path }) => path.toLowerCase())).size !== files.length) return fail('import')
  const format = formatOf(files[0]?.path ?? '')
  const name = nameOf(value['name'])
  return format && name ? { name, format, files, ...parseMade(value['made']) } : fail('import')
}

const isPng = (value: unknown): value is Uint8Array<ArrayBuffer> =>
  value instanceof Uint8Array && value.length <= PREVIEW_BYTES && value[0] === 0x89 && value[1] === 0x50

export function parseAssetDetails(value: unknown): AssetDetails {
  if (!isRecord(value)) return fail('model details')
  const stats = parseStats(value['stats'])
  const { preview } = value
  if (!stats || !isPng(preview)) return fail('model details')
  return { id: parseAssetId(value['id']), stats, warnings: texts(value['warnings']), preview }
}

export function parseAssetChange(value: unknown): AssetChange {
  if (!isRecord(value)) return fail('change')
  const { folder, unit, up, preview } = value
  const name = nameOf(value['name'])
  return {
    id: parseAssetId(value['id']),
    ...(name ? { name } : {}),
    ...(typeof folder === 'string' ? { folder: nameOf(folder) } : {}),
    ...(isUnit(unit) ? { unit } : {}),
    ...(isUp(up) ? { up } : {}),
    ...(isPng(preview) ? { preview } : {})
  }
}
