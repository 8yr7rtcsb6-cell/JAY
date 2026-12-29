import { create } from 'zustand'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { HandSettings } from '@shared/hands'
import type { ProviderStatus, Settings, Telemetry } from '@shared/types'
import type { VoiceSettings, VoiceStatus } from '@shared/voice'

const CPU_SAMPLES = 40

interface SystemState {
  settings: Settings
  /** Null until the first check finishes. */
  provider: ProviderStatus | null
  voice: VoiceStatus | null
  telemetry: Telemetry | null
  /** Recent CPU load, oldest first. */
  cpuHistory: number[]
  loadSettings: () => Promise<void>
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  updateVoice: (patch: Partial<VoiceSettings>) => Promise<void>
  updateHands: (patch: Partial<HandSettings>) => Promise<void>
  refreshVoice: () => Promise<void>
  refreshConnections: () => Promise<void>
  refreshTelemetry: () => Promise<void>
}

export const useSystem = create<SystemState>()((set, get) => ({
  settings: DEFAULT_SETTINGS,
  provider: null,
  voice: null,
  telemetry: null,
  cpuHistory: [],
  loadSettings: async () => set({ settings: await window.jay.settings.get() }),
  updateSettings: async (patch) => {
    set({ settings: await window.jay.settings.update(patch) })
    if (patch.localOnly !== undefined || patch.endpoint || patch.model || patch.speechEndpoint || patch.mode || patch.smart) await get().refreshConnections()
  },
  refreshConnections: async () => {
    const [provider] = await Promise.all([window.jay.provider.status(), get().refreshVoice()])
    // Polled as well, so the same answer as before mustn't draw anything again.
    if (JSON.stringify(provider) !== JSON.stringify(get().provider)) set({ provider })
  },
  refreshVoice: async () => {
    const voice = await window.jay.voice.status()
    // Polled, so only a real change should wake up whoever listens.
    if (JSON.stringify(voice) !== JSON.stringify(get().voice)) set({ voice })
  },
  updateVoice: async (patch) => {
    // Applied at once, so a slider that is still moving builds on its own last value.
    const voice = { ...get().settings.voice, ...patch }
    set({ settings: { ...get().settings, voice } })
    await window.jay.settings.update({ voice })
    if (patch.recogniser) await get().refreshVoice()
  },
  updateHands: async (patch) => {
    const hands = { ...get().settings.hands, ...patch }
    set({ settings: { ...get().settings, hands } })
    await window.jay.settings.update({ hands })
  },
  refreshTelemetry: async () => {
    const telemetry = await window.jay.telemetry.read()
    set({ telemetry, cpuHistory: [...get().cpuHistory, telemetry.cpu].slice(-CPU_SAMPLES) })
  }
}))
