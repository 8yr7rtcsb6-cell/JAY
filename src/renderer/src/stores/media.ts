import { create } from 'zustand'
import { allowsLevel, LEVEL_IDS, packsFor, VIDEO_SECONDS, type LevelId, type MediaKind, type MediaRequest, type MediaState, type PackId } from '@shared/media'
import { usePlan } from './plan'

interface Draft {
  kind: MediaKind
  prompt: string
  shape: MediaRequest['shape']
  level: Record<MediaKind, LevelId>
  seconds: number
  from: string | null
}

interface MediaStoreState {
  /** Null until it was asked for the first time. */
  state: MediaState | null
  draft: Draft
  selected: string | null
  error: string | null
  load: () => Promise<void>
  receive: (state: MediaState) => void
  edit: (change: Partial<Draft>) => void
  select: (id: string | null) => void
  /** Starts with what is in the draft. Resolves once it is done. */
  make: () => Promise<void>
  /** What is missing for the draft, one after the other. */
  install: (packs: PackId[]) => Promise<void>
  removePack: (pack: PackId) => Promise<void>
  remove: (id: string) => Promise<void>
  save: (id: string) => Promise<void>
}

const message = (error: unknown): string => (error instanceof Error ? error.message.replace(/^.*?Error: /, '') : String(error))

/** What the draft asks for, no larger than the plan allows. The main process checks it again. */
export function requestOf({ kind, prompt, shape, level, seconds, from }: Draft): MediaRequest {
  const { media } = usePlan.getState().access.limits
  const wanted = level[kind]
  const most = media[kind]
  const length = VIDEO_SECONDS.findLast((entry) => entry <= Math.min(seconds, media.videoSeconds)) ?? VIDEO_SECONDS[0]
  return { kind, prompt: prompt.trim(), shape, level: most && !allowsLevel(most, wanted) ? most : wanted, seconds: kind === 'video' ? length : 0, from: kind === 'video' ? from : null, seed: null }
}
export const missingFor = (state: MediaState, { kind, level }: Pick<MediaRequest, 'kind' | 'level'>): PackId[] => packsFor(kind, level).filter((pack) => !state.installed.includes(pack))

export const useMedia = create<MediaStoreState>()((set, get) => ({
  state: null,
  // The quickest first: on a computer without a graphics card everything else takes very long.
  draft: { kind: 'picture', prompt: '', shape: 'wide', level: { picture: LEVEL_IDS[0] ?? 'quick', video: LEVEL_IDS[0] ?? 'quick' }, seconds: 2, from: null },
  selected: null,
  error: null,
  load: async () => {
    try {
      set({ state: await window.jay.media.state() })
    } catch (error) {
      set({ error: message(error) })
    }
  },
  receive: (state) => set({ state }),
  edit: (change) => set({ draft: { ...get().draft, ...change }, error: null }),
  select: (selected) => set({ selected }),
  make: async () => {
    set({ error: null })
    try {
      const reply = await window.jay.media.make(requestOf(get().draft))
      if (reply.ok) set({ selected: reply.value.id })
      else if (!reply.stopped) set({ error: reply.message })
    } catch (error) {
      set({ error: message(error) })
    }
  },
  install: async (packs) => {
    set({ error: null })
    try {
      for (const pack of packs) {
        const reply = await window.jay.media.install(pack)
        if (!reply.ok) return set({ error: reply.message })
        if (!reply.value) return
      }
    } catch (error) {
      set({ error: message(error) })
    }
  },
  removePack: async (pack) => {
    const reply = await window.jay.media.removePack(pack)
    set({ error: reply.ok ? null : reply.message })
  },
  remove: async (id) => {
    const reply = await window.jay.media.remove(id)
    if (!reply.ok) return set({ error: reply.message })
    const { draft, selected } = get()
    set({ selected: selected === id ? null : selected, draft: draft.from === id ? { ...draft, from: null } : draft })
  },
  save: async (id) => {
    const reply = await window.jay.media.save(id).catch(() => ({ ok: false as const, message: 'The file couldn’t be saved there.' }))
    set({ error: reply.ok ? null : reply.message })
  }
}))
