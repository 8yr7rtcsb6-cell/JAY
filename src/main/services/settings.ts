import { DEFAULT_SETTINGS } from '@shared/defaults'
import { isCloudModel } from '@shared/providers'
import type { Settings } from '@shared/types'
import { SYSTEM_VOICE } from '@shared/voice'
import { parseSettingsPatch } from '../ipc/validate'
import { isRecord } from './guards'
import { createJsonFile } from './jsonFile'

export interface SettingsStore {
  get: () => Settings
  update: (patch: Partial<Settings>) => Promise<Settings>
  onChange: (listener: (now: Settings, before: Settings) => void) => void
}

/** Reads settings of any age. */
function read(value: unknown): Partial<Settings> {
  const saved = upgradeModel(parseSettingsPatch(value))
  // Whoever has settings from before the first-time set-up existed doesn't need it any more.
  if (isRecord(value)) saved.setupDone ??= true
  if (saved.voice || !isRecord(value) || value['speakReplies'] !== true) return saved
  // Reading aloud used to be a single switch for all replies, with the system's voice.
  return { ...saved, voice: { ...DEFAULT_SETTINGS.voice, replies: 'always', voice: SYSTEM_VOICE } }
}

/** Before modes, a paid model was picked in `model`. Keep using it for whoever did that. */
function upgradeModel(saved: Partial<Settings>): Partial<Settings> {
  if (saved.mode || !saved.model || !isCloudModel(saved.model)) return saved
  return { ...saved, mode: 'smart', smart: { ...DEFAULT_SETTINGS.smart, pinned: saved.model }, model: '' }
}

export async function createSettingsStore(path: string): Promise<SettingsStore> {
  const file = createJsonFile(path)
  let current: Settings = { ...DEFAULT_SETTINGS, ...read(await file.read()) }
  const listeners: ((now: Settings, before: Settings) => void)[] = []
  return {
    get: () => current,
    onChange: (listener) => void listeners.push(listener),
    update: async (patch) => {
      const before = current
      current = { ...current, ...patch }
      for (const listener of listeners) listener(current, before)
      await file.write(current)
      return current
    }
  }
}
