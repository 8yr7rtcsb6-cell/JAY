import { create } from 'zustand'
import { plain } from '@shared/remember'
import type { MemoryEntry, MemoryTopic } from '@shared/types'
import { persist } from '@/lib/persist'

interface MemoryState {
  memories: MemoryEntry[]
  hydrate: (memories: MemoryEntry[]) => void
  /** Only ever called for something the user wrote or said yes to. */
  add: (text: string, topic?: MemoryTopic) => void
  change: (id: string, change: Partial<Pick<MemoryEntry, 'text' | 'topic'>> & { paused?: boolean }) => void
  /** For good, also in the backups. */
  remove: (id: string) => void
}

export const useMemory = create<MemoryState>()((set, get) => {
  const commit = (memories: MemoryEntry[]): void => {
    set({ memories })
    persist('memories', memories)
  }
  return {
    memories: [],
    hydrate: (memories) => set({ memories }),
    add: (text, topic = 'other') => {
      const { memories } = get()
      const entry = { id: crypto.randomUUID(), text: text.trim(), topic, createdAt: Date.now() }
      if (!entry.text || memories.some((known) => plain(known.text) === plain(entry.text))) return
      commit([entry, ...memories])
    },
    change: (id, { paused, ...change }) =>
      commit(
        get().memories.map((entry) => {
          if (entry.id !== id) return entry
          const { paused: before, ...rest } = entry
          return { ...rest, ...change, ...((paused ?? before) ? { paused: true } : {}) }
        })
      ),
    remove: (id) => commit(get().memories.filter((entry) => entry.id !== id))
  }
})
