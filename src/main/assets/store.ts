import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  Asset,
  AssetChange,
  AssetDetails,
  AssetFile,
  AssetLibrary,
  AssetReceipt,
  AssetUpload
} from '@shared/assets'
import { parseList } from '../services/collections'
import { isRecord } from '../services/guards'
import { createJsonFile } from '../services/jsonFile'
import { AssetError, checkAsset } from './check'
import { parseAsset, parseFolders } from './parse'

export interface AssetStore {
  list: () => AssetLibrary
  /** Checks the files and keeps an exact copy. The asset shows up once `finish` was called. */
  add: (upload: AssetUpload) => Promise<AssetReceipt>
  finish: (details: AssetDetails) => Promise<Asset>
  /** The original files. Fails when they were changed or are gone. */
  read: (id: string) => Promise<AssetFile[]>
  change: (change: AssetChange) => Promise<AssetLibrary>
  setFolders: (folders: string[]) => Promise<AssetLibrary>
  /** One that an older version still needs only disappears from sight. */
  remove: (id: string) => Promise<AssetLibrary>
  /** Deletes the files of removed models that nothing needs any more. */
  sweep: () => Promise<AssetLibrary>
  /** Takes over a model from a backup, with its details. False when it is here already. */
  adopt: (asset: Asset, files: AssetFile[]) => Promise<boolean>
  /** Where the model's original file is on this computer. */
  locate: (id: string) => string
}

type Draft = Omit<Asset, 'stats' | 'preview'>

const urlOf = (png: Uint8Array): string => `data:image/png;base64,${Buffer.from(png).toString('base64')}`
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** `assets/<id>/original` holds the files exactly as they came. JAY only ever reads them again. */
export async function createAssetStore(folder: string, isNeeded: (id: string) => boolean = () => false): Promise<AssetStore> {
  const index = createJsonFile(join(folder, 'index.json'))
  const saved = await index.read()
  const record = isRecord(saved) ? saved : {}
  let assets = parseList(record['assets'], parseAsset)
  let folders = parseFolders(record['folders'])
  const drafts = new Map<string, Draft>()

  // Left behind when JAY was closed during an import. Only when the index is sound, or a damaged
  // index would take every original with it.
  if (saved !== null && Array.isArray(record['assets']) && record['assets'].length === assets.length) {
    const kept = new Set(assets.map(({ id }) => id))
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name) && !kept.has(entry.name)) {
        await rm(join(folder, entry.name), { recursive: true, force: true })
      }
    }
  }

  const library = (): AssetLibrary => ({ assets, folders })
  const save = async (): Promise<AssetLibrary> => {
    await index.write(library())
    return library()
  }
  const fileOf = (id: string, path: string): string => join(folder, id, 'original', ...path.split('/'))
  const find = (id: string): Draft => {
    const asset = assets.find((entry) => entry.id === id) ?? drafts.get(id)
    if (!asset) throw new AssetError('This model isn’t in the library any more.')
    return asset
  }

  const keep = async (id: string, files: AssetFile[]): Promise<void> => {
    try {
      for (const { path, bytes } of files) {
        const file = fileOf(id, path)
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, bytes, { flag: 'wx' })
        await chmod(file, 0o444)
      }
    } catch (error) {
      await rm(join(folder, id), { recursive: true, force: true })
      throw error
    }
  }
  const drop = async (ids: string[]): Promise<AssetLibrary> => {
    assets = assets.filter((asset) => !ids.includes(asset.id))
    await save()
    for (const id of ids) await rm(join(folder, id), { recursive: true, force: true })
    return library()
  }

  return {
    list: library,

    async add({ name, format, files, made }) {
      const warnings = checkAsset(format, files)
      const kept = files.map(({ path, bytes }) => ({ path, size: bytes.length, sha256: hashOf(bytes) }))
      const print = (list: Asset['files']): string => list.map(({ path, sha256 }) => `${path} ${sha256}`).join('\n')
      const known = assets.find((asset) => print(asset.files) === print(kept))
      if (known) {
        assets = assets.map((asset) => {
          if (asset.id !== known.id) return asset
          const { retired: _, ...back } = asset
          return back
        })
        await save()
        return { id: known.id, warnings: known.warnings, known: true }
      }

      const id = randomUUID()
      await keep(id, files)
      drafts.set(id, {
        id,
        name,
        format,
        folder: '',
        addedAt: Date.now(),
        files: kept,
        unit: format === 'glb' || format === 'gltf' ? 'm' : 'mm',
        // STL comes from CAD and slicers, which count upwards along Z.
        up: format === 'stl' ? 'z' : 'y',
        warnings,
        ...(made ? { made } : {})
      })
      return { id, warnings, known: false }
    },

    async finish({ id, stats, warnings, preview }) {
      const draft = drafts.get(id)
      if (!draft) throw new AssetError('This import was cancelled.')
      const asset: Asset = {
        ...draft,
        stats,
        warnings: [...draft.warnings, ...warnings],
        preview: urlOf(preview)
      }
      drafts.delete(id)
      assets = [asset, ...assets]
      await save()
      return asset
    },

    async read(id) {
      const { files } = find(id)
      return Promise.all(
        files.map(async ({ path, sha256 }) => {
          const bytes = await readFile(fileOf(id, path)).catch(() => {
            throw new AssetError(`The file ${path} of this model is gone from JAY’s library.`)
          })
          if (hashOf(bytes) !== sha256) {
            throw new AssetError(`The file ${path} of this model was changed or damaged. Import it again.`)
          }
          return { path, bytes: new Uint8Array(bytes) }
        })
      )
    },

    change({ id, preview, ...rest }) {
      find(id)
      const patch = { ...rest, ...(preview ? { preview: urlOf(preview) } : {}) }
      assets = assets.map((asset) => (asset.id === id ? { ...asset, ...patch } : asset))
      if (patch.folder && !folders.includes(patch.folder)) folders = [...folders, patch.folder]
      return save()
    },

    setFolders(next) {
      folders = next
      // What was in a folder that is gone stays in the library, without a folder.
      assets = assets.map((asset) => (folders.includes(asset.folder) ? asset : { ...asset, folder: '' }))
      return save()
    },

    async remove(id) {
      drafts.delete(id)
      if (!isNeeded(id)) return drop([id])
      assets = assets.map((asset) => (asset.id === id ? { ...asset, retired: true } : asset))
      return save()
    },
    sweep: () => drop(assets.filter(({ id, retired }) => retired && !isNeeded(id)).map(({ id }) => id)),
    async adopt(asset, files) {
      if (assets.some(({ id }) => id === asset.id)) return false
      const sound = asset.files.length === files.length && asset.files.every(({ path, sha256 }) => files.some((file) => file.path === path && hashOf(file.bytes) === sha256))
      if (!sound) throw new AssetError(`The files of ${asset.name} in this backup are damaged.`)
      await keep(asset.id, files)
      assets = [...assets, asset]
      if (asset.folder && !folders.includes(asset.folder)) folders = [...folders, asset.folder]
      await save()
      return true
    },

    locate: (id) => {
      const [model] = find(id).files
      return fileOf(id, model?.path ?? '')
    }
  }
}
