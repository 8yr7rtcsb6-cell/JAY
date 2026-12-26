import { create } from 'zustand'
import type { SectionId } from '@/app/sections'

export type SettingsTab =
  | 'services' | 'spending' | 'local' | 'personality' | 'voice' | 'camera' | 'hands' | 'look' | 'quality' | 'machines' | 'tools' | 'memory' | 'copy' | 'privacy' | 'shortcuts' | 'plans' | 'security' | 'about'

interface UiState {
  section: SectionId
  /** True while the user's latest changes could not be written to disk. */
  saveFailed: boolean
  /** When something was last written to the disk. */
  savedAt: number | null
  settingsTab: SettingsTab
  go: (section: SectionId) => void
  openSettings: (tab: SettingsTab) => void
}

export const useUi = create<UiState>()((set) => ({
  section: 'dashboard',
  saveFailed: false,
  savedAt: null,
  settingsTab: 'services',
  go: (section) => set({ section }),
  openSettings: (settingsTab) => set({ section: 'settings', settingsTab })
}))
