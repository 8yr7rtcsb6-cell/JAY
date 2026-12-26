import { create } from 'zustand'
import type { DownloadEvent } from '@shared/types'
import { useSystem } from './system'

interface DownloadsState {
  /** The model being downloaded, or the last one if it failed or was cancelled. */
  model: string | null
  running: boolean
  completed: number
  /** 0 until Ollama reports a size. */
  total: number
  error: string | null
  start: (model: string) => void
  cancel: () => void
  receive: (event: DownloadEvent) => void
}

export const useDownloads = create<DownloadsState>()((set, get) => ({
  model: null,
  running: false,
  completed: 0,
  total: 0,
  error: null,

  start: (model) => {
    if (get().running) return
    set({ model, running: true, completed: 0, total: 0, error: null })
    window.jay.provider.download(model).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      get().receive({ model, type: 'error', message })
    })
  },
  cancel: () => void window.jay.provider.cancelDownload(),

  receive: (event) => {
    switch (event.type) {
      case 'progress':
        set({ completed: event.completed, total: event.total })
        break
      case 'done':
        set({ model: null, running: false })
        void useSystem.getState().refreshConnections()
        break
      case 'cancelled':
        set({ running: false })
        break
      case 'error':
        set({ running: false, error: event.message })
        break
    }
  }
}))
