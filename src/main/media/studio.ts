import { randomInt, randomUUID } from 'node:crypto'
import { allowsLevel, packsFor, SEED_MOST, type MediaItem, type MediaLimits, type MediaProgress, type MediaRequest, type MediaState, type PackId } from '@shared/media'
import { cancelled } from '../engineering/launch'
import { checkWords, plainPrompt } from './allowed'
import type { MediaEngine } from './engine'
import { MediaError } from './error'
import type { MediaFiles } from './files'
import type { MediaStore } from './store'

export interface MediaStudio {
  state: () => Promise<MediaState>
  /** One at a time, because each takes all the computer has. */
  make: (request: MediaRequest) => Promise<MediaItem>
  cancel: () => void
  install: (pack: PackId) => Promise<boolean>
  cancelInstall: () => void
  removePack: (pack: PackId) => Promise<void>
  preview: (id: string) => Promise<Uint8Array>
  content: (id: string) => Promise<Uint8Array>
  remove: (id: string) => Promise<void>
  /** False when the user didn't choose a place. */
  save: (id: string) => Promise<boolean>
}

interface Dependencies {
  engine: MediaEngine
  files: MediaFiles
  store: MediaStore
  unsupported: string | null
  memoryGb: number
  /** Throws when the plan doesn't have it at all. */
  requirePlan: () => void
  limits: () => MediaLimits
  /** Says what a plan would need. */
  beyond: (what: string) => Error
  /** A small JPEG of a PNG. */
  shrink: (png: Uint8Array) => Uint8Array
  saveFile: (name: string, kind: MediaItem['kind'], content: () => Promise<Uint8Array>) => Promise<boolean>
  /** Keeps the computer awake until the result is called. */
  stayAwake: () => () => void
  emit: (state: MediaState) => void
  now: () => number
}

const nameOf = ({ prompt, kind }: MediaItem): string => {
  const name = prompt.replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()
  return `${name || 'JAY'}.${kind === 'picture' ? 'png' : 'webm'}`
}

export function createMediaStudio({ engine, files, store, unsupported, memoryGb, requirePlan, limits, beyond, shrink, saveFile, stayAwake, emit, now }: Dependencies): MediaStudio {
  let progress: MediaProgress | null = null
  let running: AbortController | null = null
  let graphics: string[] | null = null
  const view = (): MediaState => ({ unsupported, installed: files.installed(), sizes: files.sizes(), graphics, memoryGb, items: store.list(), download: files.current(), progress })
  const tell = (): void => emit(view())
  const lookAround = async (): Promise<void> => {
    if (graphics === null && files.installed().includes('engine')) graphics = await engine.graphics().catch(() => null)
  }

  return {
    async state() {
      await lookAround()
      return view()
    },
    async make(request) {
      requirePlan()
      if (unsupported) throw new MediaError(unsupported)
      const most = limits()
      if (!allowsLevel(most[request.kind], request.level)) throw beyond(request.kind === 'picture' ? 'Pictures of this size' : 'Videos of this quality')
      if (request.kind === 'video' && request.seconds > most.videoSeconds) throw beyond(`Videos longer than ${most.videoSeconds} seconds`)
      checkWords(request.prompt)
      const words = plainPrompt(request.prompt)
      if (!words) throw new MediaError('Describe what JAY should make.')
      const installed = files.installed()
      if (packsFor(request.kind, request.level).some((pack) => !installed.includes(pack))) throw new MediaError('JAY needs a download for this first.')
      if (running) throw new MediaError('JAY is still making something. Wait until it is done, or stop it.')
      const controller = new AbortController()
      running = controller
      const startedAt = now()
      progress = { request, startedAt, part: 1, parts: 1, done: 0, doing: 'starting' }
      tell()
      const sleep = stayAwake()
      try {
        const start = request.from ? await store.content(request.from) : null
        if (request.from && store.list().find(({ id }) => id === request.from)?.kind !== 'picture') throw new MediaError('A video can only start with a picture.')
        const seed = request.seed ?? randomInt(SEED_MOST)
        const made = await engine.make(
          request, words, seed, start,
          (step) => {
            progress = { request, startedAt, ...step }
            tell()
          },
          controller.signal
        )
        // Stopped at the very end, or the account was closed meanwhile.
        if (controller.signal.aborted) throw cancelled()
        const item: MediaItem = {
          id: randomUUID(), kind: request.kind, prompt: request.prompt, width: made.width, height: made.height, seconds: request.seconds,
          level: request.level, seed, from: request.from, madeAt: now(), took: Math.round((now() - startedAt) / 1000), bytes: made.bytes.length
        }
        await store.add(item, made.bytes, made.first ?? shrink(made.bytes))
        return item
      } finally {
        sleep()
        running = null
        progress = null
        tell()
      }
    },
    cancel: () => running?.abort(),
    async install(pack) {
      requirePlan()
      if (unsupported) throw new MediaError(unsupported)
      try {
        const done = await files.install(pack, tell)
        await lookAround()
        return done
      } finally {
        tell()
      }
    },
    cancelInstall: () => files.cancel(),
    async removePack(pack) {
      if (running) throw new MediaError('JAY is still making something. Wait until it is done, or stop it.')
      await files.remove(pack)
      if (pack === 'engine') graphics = null
      tell()
    },
    preview: (id) => store.preview(id),
    content: (id) => store.content(id),
    async remove(id) {
      await store.remove(id)
      tell()
    },
    async save(id) {
      const item = store.list().find((entry) => entry.id === id)
      if (!item) throw new MediaError('This isn’t here any more.')
      return saveFile(nameOf(item), item.kind, () => store.content(id))
    }
  }
}
