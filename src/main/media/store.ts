import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaItem } from '@shared/media'
import type { Safe } from '../security/safe'
import { parseList } from '../services/collections'
import { isRecord } from '../services/guards'
import { MediaError } from './error'
import { parseMediaItem } from './parse'

export interface MediaStore {
  list: () => MediaItem[]
  add: (item: MediaItem, content: Uint8Array, preview: Uint8Array) => Promise<void>
  content: (id: string) => Promise<Buffer>
  preview: (id: string) => Promise<Buffer>
  remove: (id: string) => Promise<void>
}

/** `media/<id>/` holds the picture or video and a small preview, sealed with the account's key. */
export async function createMediaStore(folder: string, safe: Safe): Promise<MediaStore> {
  await mkdir(folder, { recursive: true })
  const index = safe.json(join(folder, 'index.json'))
  const saved = await index.read()
  const listed = isRecord(saved) && Array.isArray(saved['items']) ? saved['items'] : null
  let items = parseList(listed, parseMediaItem)

  // Left behind when JAY was closed in the middle. Only when the list is sound, or a damaged one would take everything with it.
  if (listed?.length === items.length) {
    const kept = new Set(items.map(({ id }) => id))
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && /^[0-9a-f-]{36}$/.test(entry.name) && !kept.has(entry.name)) await rm(join(folder, entry.name), { recursive: true, force: true })
    }
  }

  const save = (): Promise<void> => index.write({ items })
  const read = async (id: string, name: 'content' | 'preview'): Promise<Buffer> => {
    if (!items.some((item) => item.id === id)) throw new MediaError('This isn’t here any more.')
    return safe.read(join(folder, id, name)).catch(() => {
      throw new MediaError('The file was changed or damaged, or is gone.')
    })
  }

  return {
    list: () => items,
    async add(item, content, preview) {
      const own = join(folder, item.id)
      try {
        await mkdir(own, { recursive: true, mode: 0o700 })
        await safe.write(join(own, 'content'), content, { fresh: true })
        await safe.write(join(own, 'preview'), preview, { fresh: true })
      } catch (error) {
        await rm(own, { recursive: true, force: true })
        throw error
      }
      items = [item, ...items]
      await save()
    },
    content: (id) => read(id, 'content'),
    preview: (id) => read(id, 'preview'),
    async remove(id) {
      items = items.filter((item) => item.id !== id)
      await save()
      await rm(join(folder, id), { recursive: true, force: true })
    }
  }
}
