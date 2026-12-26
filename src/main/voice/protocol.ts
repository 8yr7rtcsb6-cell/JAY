import type { Sound } from '@shared/voice'
import type { Detection } from './listener'

/** What the speech process can do. Both ends of the wire share this. */
export interface EngineCalls {
  detect: { input: { samples: Float32Array; models: string }; output: Detection }
  transcribe: {
    input: { samples: Float32Array; model: string; language: string; prompt?: string }
    output: string
  }
  speak: { input: { text: string; folder: string; speed: number }; output: Sound }
}
export type EngineCall = keyof EngineCalls

export type EngineRequest = {
  [Call in EngineCall]: { id: number; call: Call; input: EngineCalls[Call]['input'] }
}[EngineCall]

export type EngineResponse = { id: number } & ({ output: unknown } | { error: string })
