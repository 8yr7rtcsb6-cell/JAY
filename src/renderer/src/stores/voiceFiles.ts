import { create } from 'zustand'
import type { VoiceDownload, VoiceFileId } from '@shared/voice'
import { useSystem } from './system'

const NONE: VoiceFileId[] = []

/** Speech models and voices on this computer. */
export const useInstalled = (): VoiceFileId[] => useSystem((state) => state.voice?.installed ?? NONE)

interface VoiceFilesState {
  current: VoiceDownload | null
  error: { id: VoiceFileId; message: string } | null
  /** Downloads one after the other. Resolves to whether all of them arrived. */
  install: (ids: VoiceFileId[]) => Promise<boolean>
  cancel: () => void
  remove: (id: VoiceFileId) => Promise<void>
  receive: (progress: VoiceDownload) => void
}

export const useVoiceFiles = create<VoiceFilesState>()((set, get) => ({
  current: null,
  error: null,
  install: async (ids) => {
    if (get().current) return false
    for (const id of ids) {
      set({ current: { id, completed: 0, total: 0 }, error: null })
      try {
        if (!(await window.jay.voice.install(id))) {
          set({ current: null })
          return false
        }
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        // Electron puts the name of the call in front.
        set({ current: null, error: { id, message: text.replace(/^.*?Error: /, '') } })
        return false
      }
      await useSystem.getState().refreshVoice()
    }
    set({ current: null })
    return true
  },
  cancel: () => void window.jay.voice.cancelInstall(),
  remove: async (id) => {
    await window.jay.voice.remove(id)
    await useSystem.getState().refreshVoice()
  },
  receive: (current) => {
    if (get().current) set({ current })
  }
}))
