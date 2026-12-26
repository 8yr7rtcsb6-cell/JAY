import {
  isPiperVoice,
  type ListenMode,
  type Sound,
  type SpeakRequest,
  type VoiceDownload,
  type VoiceEvent,
  type VoiceFileId,
  type VoiceSettings,
  type VoiceStatus
} from '@shared/voice'
import type { SpeechServer } from './server'
import type { SpeechEngine } from './client'
import type { VoiceFiles } from './files'
import { createListener } from './listener'
import { WAKE_PROMPT } from './wake'

interface Dependencies {
  engine: SpeechEngine
  files: VoiceFiles
  /** The user's own whisper.cpp server, for whoever prefers that. */
  server: SpeechServer
  settings: () => VoiceSettings
  /** Folder with the wake-word and speech detectors that come with JAY. */
  detectors: string
  emit: (event: VoiceEvent) => void
}

export interface Voice {
  status: () => Promise<VoiceStatus>
  listen: (mode: ListenMode) => void
  feed: (samples: Float32Array) => void
  speak: (request: SpeakRequest) => Promise<Sound>
  install: (id: VoiceFileId, report: (progress: VoiceDownload) => void) => Promise<boolean>
  cancelInstall: () => void
  remove: (id: VoiceFileId) => Promise<void>
  /** Stops listening and ends the speech process. */
  stop: () => void
}

/** Leaves out sentences that Whisper wrote twice in a row, also when it was cut off during the repeat. */
function dropRepeats(text: string): string {
  const kept: string[] = []
  for (const sentence of text.split(/(?<=[.!?。？！])\s+/)) {
    const previous = kept.at(-1)
    if (previous && previous.toLowerCase().startsWith(sentence.toLowerCase().replace(/[.!?\s]+$/, ''))) continue
    kept.push(sentence)
  }
  return kept.join(' ')
}

/** Whisper marks silence and noises, such as [BLANK_AUDIO] or (wind blowing). */
export const cleanTranscript = (text: string): string =>
  dropRepeats(text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, ' ').replace(/\s+/g, ' ').trim())

export function createVoice({ engine, files, server, settings, detectors, emit }: Dependencies): Voice {
  let listening: ListenMode = 'off'

  const listener = createListener({
    detect: (samples) => engine.call('detect', { samples, models: detectors }),
    transcribe: async (samples, called) => {
      const { recogniser, language } = settings()
      const prompt = called ? { prompt: WAKE_PROMPT } : {}
      if (recogniser === 'server') {
        return cleanTranscript(await server.transcribe({ samples, language, ...prompt }))
      }
      if (!files.installed().includes(recogniser)) {
        throw new Error('JAY needs a speech recognition model first. Download one in Settings.')
      }
      const model = files.path(recogniser, 'model.bin')
      return cleanTranscript(await engine.call('transcribe', { samples, language, model, ...prompt }))
    },
    emit
  })

  const listen = (mode: ListenMode): void => {
    listening = mode
    listener.setMode(mode)
  }

  return {
    async status() {
      const { recogniser } = settings()
      return {
        installed: files.installed(),
        serverOnline: recogniser === 'server' && (await server.isOnline())
      }
    },
    listen,
    feed(samples) {
      if (listening === 'off') return
      listener.feed(samples).catch((error: unknown) => {
        // One report is enough. Every piece of sound after this would fail the same way.
        if (listening === 'off') return
        listen('off')
        emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    },
    async speak({ text, voice }) {
      const id = voice ?? settings().voice
      if (!isPiperVoice(id) || !files.installed().includes(id)) {
        throw new Error('This voice isn’t installed. Download it in Settings.')
      }
      const folder = files.path(id, '')
      return engine.call('speak', { text, folder, speed: settings().speed })
    },
    install: files.install,
    cancelInstall: files.cancel,
    async remove(id) {
      // Windows can't delete a file that is still loaded.
      engine.stop()
      await files.remove(id)
    },
    stop() {
      listen('off')
      engine.stop()
    }
  }
}
