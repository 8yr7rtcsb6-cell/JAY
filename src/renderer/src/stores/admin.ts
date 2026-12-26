import { create } from 'zustand'
import type { Standing } from '@shared/admin'
import { usePlan } from './plan'

interface AdminStore {
  /** What the server last said about whoever is signed in online. Only for showing things: the database decides. */
  standing: Standing | null
  /** A message from JAY's administrator that was closed. */
  closed: string
  load: () => Promise<void>
  /** Asks the server, not only the main process. */
  refresh: () => Promise<void>
  close: () => void
}

export const useAdmin = create<AdminStore>()((set, get) => ({
  standing: null,
  closed: '',
  load: async () => {
    const [standing] = await Promise.all([window.jay.admin.standing(), usePlan.getState().load()])
    set({ standing })
  },
  refresh: async () => {
    await window.jay.admin.refresh()
    await get().load()
  },
  close: () => set({ closed: get().standing?.settings.notice ?? '' })
}))
