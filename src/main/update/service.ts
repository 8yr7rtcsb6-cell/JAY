import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { brotliDecompress } from 'node:zlib'
import type { UpdateView } from '@shared/update'
import { hash, isNewer, MOST_BYTES, openRelease, type Release, type ReleasePart, type Updates } from '../../../launcher/updates.cjs'
import type { Fetch } from '../cloud/http'

const unpack = promisify(brotliDecompress)
/** The list of a version's files. Larger isn't one. */
const MOST_LIST = 1024 * 1024
const LIST_MS = 20_000
/** Without a new byte for this long, a download has stopped. */
const SILENT_MS = 30_000

/** Something the user can do something about. The text is shown as it is. */
class UpdateError extends Error {}

interface Around {
  updates: Updates
  fetch: Fetch
  /** Where JAY's releases are, or empty while there is no such place. */
  address: string
  key: string
  installed: { version: string; base: string } | null
  /** The version that runs, and where its code lies. */
  version: string
  program: string
  /** Asked before each step, so that Local-only mode counts right away. */
  isLocalOnly: () => boolean
  emit: (view: UpdateView) => void
  restart: () => Promise<void>
  now?: () => number
}

export interface Updater {
  view: () => UpdateView
  look: () => Promise<UpdateView>
  /** Restarts JAY with the new version. */
  install: () => Promise<void>
  seen: () => void
  /** Whatever is on its way in stops. */
  cancel: () => void
}

/** Reads at most `most` bytes, and gives up when nothing comes any more. */
async function readAll(response: Response, most: number, signal: AbortController, onBytes: (count: number) => void): Promise<Buffer> {
  if (!response.body) throw new Error('Nothing came')
  const chunks: Uint8Array[] = []
  let size = 0
  let silent = setTimeout(() => signal.abort(), SILENT_MS)
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(silent)
      silent = setTimeout(() => signal.abort(), SILENT_MS)
      size += chunk.length
      if (size > most) throw new Error('More than was announced')
      chunks.push(chunk)
      onBytes(chunk.length)
    }
  } finally {
    clearTimeout(silent)
  }
  return Buffer.concat(chunks)
}

/** Finds newer versions of JAY's own code, fetches what changed and gets it ready for the launcher. */
export function createUpdater({ updates, fetch, address, key, installed, version, program, isLocalOnly, emit, restart, now = Date.now }: Around): Updater {
  const unable = installed === null ? 'This JAY runs from its source. Fetch the newer source and build it again.' : address === '' || key === '' ? 'This version of JAY doesn’t know where new ones are.' : null
  let state: Pick<UpdateView, 'phase' | 'latest' | 'notes' | 'got' | 'size' | 'lookedAt' | 'problem'> = { phase: 'none', latest: null, notes: '', got: 0, size: 0, lookedAt: null, problem: null }
  let running: Promise<void> | null = null
  let stop: AbortController | null = null

  const view = (): UpdateView => {
    const { last } = updates.state()
    return { unable, version, ...state, wentBack: last && { from: last.from, to: last.to }, page: address === '' ? null : `${address}/latest` }
  }
  const change = (patch: Partial<typeof state>): void => {
    state = { ...state, ...patch }
    emit(view())
  }

  const get = async (url: string, most: number, onBytes: (count: number) => void = () => undefined): Promise<Buffer> => {
    if (isLocalOnly()) throw new UpdateError('Local-only mode is on, so JAY doesn’t look for new versions.')
    const own = new AbortController()
    stop = own
    const late = setTimeout(() => own.abort(), LIST_MS)
    // The address leads on to GitHub's storage. What comes is checked, wherever it came from.
    const response = await fetch(url, { signal: own.signal, redirect: 'follow' }).finally(() => clearTimeout(late))
    if (response.status === 404) throw new UpdateError('There is no released version to compare with yet.')
    if (!response.ok) throw new UpdateError(`The place where JAY’s versions are answered with an error (${response.status}). JAY tries again later.`)
    return readAll(response, most, own, onBytes)
  }

  /** The same file from the version that runs, or null when it isn't the same. */
  const have = async ({ path, sha256 }: ReleasePart['files'][number]): Promise<Buffer | null> => {
    const content = await readFile(join(program, path)).catch(() => null)
    return content && hash(content) === sha256 ? content : null
  }

  const fetchRelease = async (release: Release, list: string): Promise<void> => {
    const next = join(dirname(updates.place(release.version)), 'next')
    await rm(next, { recursive: true, force: true })
    const put = async (path: string, content: Uint8Array): Promise<void> => {
      await mkdir(dirname(join(next, path)), { recursive: true, mode: 0o700 })
      await writeFile(join(next, path), content, { mode: 0o600 })
    }
    const missing: ReleasePart[] = []
    for (const part of release.parts) {
      const files: { path: string; content: Buffer }[] = []
      for (const file of part.files) {
        const content = await have(file)
        if (!content) break
        files.push({ path: file.path, content })
      }
      if (files.length < part.files.length) missing.push(part)
      else for (const { path, content } of files) await put(path, content)
    }
    change({ phase: 'fetching', got: 0, size: missing.reduce((sum, { size }) => sum + size, 0) })
    for (const part of missing) {
      const packed = await get(`${address}/download/v${release.version}/${part.name}`, part.size, (count) => change({ got: state.got + count }))
      if (hash(packed) !== part.sha256) throw new UpdateError('Part of the new version arrived damaged. JAY threw it away and tries again later.')
      const size = part.files.reduce((sum, file) => sum + file.size, 0)
      const content = await unpack(packed, { maxOutputLength: Math.min(Math.max(size, 1), MOST_BYTES) })
      let at = 0
      for (const file of part.files) {
        await put(file.path, content.subarray(at, at + file.size))
        at += file.size
      }
    }
    await put('update.json', Buffer.from(list, 'utf8'))
    const place = updates.place(release.version)
    await rm(place, { recursive: true, force: true })
    await rename(next, place)
    // Reads every file again from the disk.
    if (!updates.isWhole(release.version)) {
      await rm(place, { recursive: true, force: true })
      throw new UpdateError('The new version wasn’t complete on your disk. JAY threw it away and tries again later.')
    }
  }

  const look = async (): Promise<void> => {
    if (!installed || unable !== null) return
    const before = state.phase
    change({ phase: 'looking', problem: null })
    try {
      const list = (await get(`${address}/latest/download/update.json`, MOST_LIST)).toString('utf8')
      let release: Release
      try {
        release = openRelease(list, key)
      } catch {
        throw new UpdateError('JAY found a new version that isn’t signed the way it has to be, so JAY didn’t take it.')
      }
      change({ lookedAt: now() })
      if (!isNewer(release.version, version)) return change({ phase: 'none', latest: null, notes: '' })
      const found = { latest: release.version, notes: release.notes }
      if (updates.state().bad.includes(release.version)) return change({ phase: 'none', ...found, problem: `Version ${release.version} didn’t work on this computer, so JAY waits for the next one.` })
      if (release.base !== installed.base) return change({ phase: 'installer', ...found })
      change(found)
      if (!updates.isWhole(release.version)) await fetchRelease(release, list)
      change({ phase: 'ready' })
    } catch (error) {
      // What was ready before still is.
      const isReady = before === 'ready' && state.latest !== null && updates.isWhole(state.latest)
      const full = (error as NodeJS.ErrnoException).code === 'ENOSPC'
      change({ phase: isReady ? 'ready' : 'none', problem: isLocalOnly() ? null : error instanceof UpdateError ? error.message : full ? 'There isn’t enough room on the disk for the new version.' : 'JAY couldn’t reach the place where its new versions are. It tries again later.' })
    }
  }

  return {
    view,
    async look() {
      running ??= look().finally(() => { running = null })
      await running
      return view()
    },
    async install() {
      if (state.phase !== 'ready' || state.latest === null) throw new Error('Nothing is ready')
      updates.use(state.latest)
      await restart()
    },
    seen() {
      updates.seen()
      emit(view())
    },
    cancel: () => stop?.abort()
  }
}
