import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { LOCAL_ONLY } from '@shared/endpoint'
import { PACK_IDS, type MediaDownload, type PackId } from '@shared/media'
import { openZip } from '../computer/documents/zip'
import { MediaError } from './error'
import type { Pack, PackFile } from './packs'

const REPORT_EVERY_MS = 250
/** What has to stay free, because a full disk harms more than JAY. */
const SPARE = 2 * 1024 ** 3
/** The largest library of the program has 125 MB. */
const LARGEST = 400 * 1024 * 1024
/** The program and its libraries. Its web server and start scripts stay in the archive. */
const WANTED = /^(?!start-server|sd-server)[\w.+-]+$/

export interface MediaFiles {
  installed: () => PackId[]
  sizes: () => Record<PackId, number>
  path: (pack: PackId, name: string) => string
  current: () => MediaDownload | null
  /** Resolves to false when the user stopped it. What arrived is kept, and the next try goes on from there. */
  install: (pack: PackId, report: () => void) => Promise<boolean>
  cancel: () => void
  remove: (pack: PackId) => Promise<void>
}

const sizeOf = async (path: string): Promise<number> => (await stat(path).catch(() => null))?.size ?? 0

async function hashOf(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash, { signal })
  return hash.digest('hex')
}

export async function createMediaFiles(
  folder: string,
  { packs, mayDownload, free = async () => { const { bavail, bsize } = await statfs(folder); return bavail * bsize } }: { packs: Partial<Record<PackId, Pack>>; mayDownload: () => boolean; free?: () => Promise<number> }
): Promise<MediaFiles> {
  await mkdir(folder, { recursive: true })
  const nameOf = (id: PackId): string => `${id}-${packs[id]?.version ?? 'none'}`
  const present = new Set<PackId>()
  const wanted = new Set(PACK_IDS.flatMap((id) => [nameOf(id), `${nameOf(id)}.part`]))
  for (const name of await readdir(folder)) {
    const id = PACK_IDS.find((entry) => nameOf(entry) === name)
    if (id && packs[id]) present.add(id)
    // From an older JAY, which used another version.
    else if (!wanted.has(name) && /^(?:engine|picture|video|full)-[\w.]+$/.test(name)) await rm(join(folder, name), { recursive: true, force: true })
  }
  const total = (id: PackId): number => (packs[id]?.files ?? []).reduce((sum, { bytes }) => sum + bytes, 0)
  let running: AbortController | null = null
  let current: MediaDownload | null = null

  async function download(file: PackFile, target: string, signal: AbortSignal, onBytes: (count: number) => void): Promise<void> {
    let have = await sizeOf(target)
    if (have > file.bytes) {
      await rm(target, { force: true })
      have = 0
    }
    if (have < file.bytes) {
      const response = await fetch(file.url, { signal, headers: have > 0 ? { Range: `bytes=${have}-` } : {} })
      if (!response.ok || !response.body) throw new MediaError(`The download site answered with HTTP ${response.status}. Try again later.`)
      // Not every server goes on where it stopped. One that doesn't starts over.
      const goesOn = response.status === 206
      onBytes(goesOn ? have : 0)
      let arrived = goesOn ? have : 0
      const count = new Transform({
        transform(chunk: Buffer, _, done) {
          arrived += chunk.length
          if (arrived > file.bytes) return done(new MediaError('The download is larger than it should be, so JAY stopped it.'))
          onBytes(chunk.length)
          done(null, chunk)
        }
      })
      await pipeline(response.body, count, createWriteStream(target, { flags: goesOn ? 'a' : 'w' }), { signal })
    } else onBytes(have)
    if ((await hashOf(target, signal)) !== file.sha256) {
      await rm(target, { force: true })
      throw new MediaError('The download arrived damaged, so JAY deleted it. Try again.')
    }
  }

  async function unpack(archive: string, into: string): Promise<void> {
    const zip = openZip(await readFile(archive), LARGEST)
    for (const name of zip.names) {
      // The names come from a file with a known checksum. Even so, none may leave the folder.
      if (!WANTED.test(name)) continue
      const bytes = zip.bytes(name)
      if (bytes) await writeFile(join(into, name), bytes, { mode: 0o755 })
    }
    await rm(archive)
  }

  return {
    installed: () => [...present],
    sizes: () => ({ engine: total('engine'), picture: total('picture'), video: total('video'), full: total('full') }),
    path: (id, name) => join(folder, nameOf(id), name),
    current: () => current,
    async install(id, report) {
      const pack = packs[id]
      if (!pack) throw new MediaError('This doesn’t exist for this computer.')
      if (present.has(id)) return true
      if (!mayDownload()) throw new MediaError(LOCAL_ONLY)
      if (running) throw new MediaError('Another download is still running.')
      const controller = new AbortController()
      running = controller
      const part = join(folder, `${nameOf(id)}.part`)
      current = { pack: id, completed: 0, total: total(id) }
      let reportedAt = 0
      try {
        await mkdir(part, { recursive: true })
        let have = 0
        for (const { name } of pack.files) have += await sizeOf(join(part, name))
        const room = await free()
        const needed = total(id) - have + SPARE
        if (room < needed) throw new MediaError(`There isn’t enough room on the disk. JAY needs ${Math.ceil(needed / 1e9)} GB free for this, and there are ${Math.floor(room / 1e9)}.`)
        let completed = 0
        for (const file of pack.files) {
          await download(file, join(part, file.name), controller.signal, (count) => {
            completed += count
            current = { pack: id, completed, total: total(id) }
            if (Date.now() - reportedAt < REPORT_EVERY_MS) return
            reportedAt = Date.now()
            report()
          })
        }
        const [first] = pack.files
        if (pack.archive && first) await unpack(join(part, first.name), part)
        await rename(part, join(folder, nameOf(id)))
        present.add(id)
        return true
      } catch (error) {
        if (controller.signal.aborted) return false
        if (error instanceof MediaError) throw error
        // What arrived so far stays, because these files take a while.
        throw new MediaError('The download was interrupted. Check your internet connection and try again: JAY goes on where it stopped.', { cause: error })
      } finally {
        running = null
        current = null
      }
    },
    cancel: () => running?.abort(),
    async remove(id) {
      if (current?.pack === id) throw new MediaError('Stop the download first.')
      present.delete(id)
      await rm(join(folder, nameOf(id)), { recursive: true, force: true })
      await rm(join(folder, `${nameOf(id)}.part`), { recursive: true, force: true })
    }
  }
}
