import { create } from 'zustand'
import {
  applyCouncilEvent,
  type CouncilEvent,
  type CouncilSession
} from '@shared/council'
import { persist } from '@/lib/persist'
import type { Seating } from '@/lib/council'

interface CouncilState {
  /** Finished councils, newest first. */
  councils: CouncilSession[]
  /** The council on screen. Null shows the form. */
  current: CouncilSession | null
  running: boolean
  draft: string
  hydrate: (councils: CouncilSession[]) => void
  setDraft: (draft: string) => void
  ask: (question: string, seating: Seating) => void
  /** Works on a question from the chat. The id is the chat message that waits for it. */
  askFor: (id: string, question: string, context: string, seating: Seating) => void
  /** Writes the final answer again from what the council already said. */
  combine: () => void
  stop: () => void
  open: (id: string) => void
  /** Back to the form. */
  close: () => void
  remove: (id: string) => void
  receive: (event: CouncilEvent) => void
}

export const useCouncil = create<CouncilState>()((set, get) => {
  const commit = (councils: CouncilSession[]): void => {
    set({ councils })
    persist('councils', councils)
  }

  const begin = (session: CouncilSession, call: () => Promise<void>): void => {
    set({ current: session, running: true })
    call().catch((error: unknown) =>
      get().receive({
        councilId: session.id,
        type: 'end',
        error: error instanceof Error ? error.message : String(error)
      })
    )
  }

  return {
    councils: [],
    current: null,
    running: false,
    draft: '',
    hydrate: (councils) => set({ councils }),
    setDraft: (draft) => set({ draft }),
    ask: (question, { members, chair }) => {
      if (get().running) return
      const request = { id: crypto.randomUUID(), question, members, chair }
      set({ draft: '' })
      begin({ ...request, createdAt: Date.now(), steps: {} }, () => window.jay.council.run(request))
    },
    askFor: (id, question, context, { members, chair }) => {
      if (get().running) return
      const request = { id, question, members, chair, ...(context ? { context } : {}) }
      begin({ ...request, createdAt: Date.now(), steps: {} }, () => window.jay.council.run(request))
    },
    combine: () => {
      const { current, running } = get()
      if (!current || running) return
      begin(current, () => window.jay.council.combine(current))
    },
    stop: () => {
      const { current, running } = get()
      if (current && running) void window.jay.council.cancel(current.id)
    },
    open: (id) => {
      const session = get().councils.find((entry) => entry.id === id)
      if (session && !get().running) set({ current: session })
    },
    close: () => {
      if (!get().running) set({ current: null })
    },
    remove: (id) => commit(get().councils.filter((entry) => entry.id !== id)),
    receive: (event) => {
      const { current, running, councils } = get()
      if (!running || current?.id !== event.councilId) return
      const session = applyCouncilEvent(current, event)
      set({ current: session })
      if (event.type !== 'end') return
      set({ running: false })
      commit([session, ...councils.filter(({ id }) => id !== session.id)])
    }
  }
})
