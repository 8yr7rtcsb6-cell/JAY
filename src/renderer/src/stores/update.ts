import { create } from 'zustand'
import type { UpdateView } from '@shared/update'

interface UpdateStore {
  view: UpdateView | null
  /** The version whose message was closed. It stays in Settings. */
  closed: string | null
  load: () => Promise<void>
  receive: (view: UpdateView) => void
  look: () => Promise<void>
  install: () => Promise<void>
  close: () => void
}

export const useUpdate = create<UpdateStore>()((set, get) => ({
  view: null,
  closed: null,
  load: async () => set({ view: await window.jay.update.state() }),
  receive: (view) => set({ view }),
  look: async () => set({ view: await window.jay.update.look() }),
  install: () => window.jay.update.install(),
  close: () => {
    const { view } = get()
    if (view?.wentBack) void window.jay.update.seen()
    else set({ closed: view?.latest ?? null })
  }
}))
