import { isLocalEndpoint, LOCAL_ONLY } from '@shared/endpoint'
import { LISTEN_RATE } from '@shared/voice'
import { encodeWav } from './wav'

const STATUS_TIMEOUT_MS = 2500
const TRANSCRIBE_TIMEOUT_MS = 120_000

export interface SpeechServer {
  isOnline: () => Promise<boolean>
  transcribe: (request: { samples: Float32Array; language: string; prompt?: string }) => Promise<string>
}

/** Talks to whisper.cpp's server. https://github.com/ggml-org/whisper.cpp/tree/master/examples/server */
export function createSpeechServer(getEndpoint: () => string, isLocalOnly: () => boolean): SpeechServer {
  /** Speech must not go to another computer either. */
  const isAway = (): boolean => isLocalOnly() && !isLocalEndpoint(getEndpoint())
  return {
    async isOnline() {
      if (isAway()) return false
      try {
        const response = await fetch(`${getEndpoint()}/health`, {
          signal: AbortSignal.timeout(STATUS_TIMEOUT_MS)
        })
        const body = (await response.json()) as { status?: string }
        return response.ok && body.status === 'ok'
      } catch {
        return false
      }
    },

    async transcribe({ samples, language, prompt }) {
      if (isAway()) throw new Error(LOCAL_ONLY)
      const form = new FormData()
      const wav = new Uint8Array(encodeWav(samples, LISTEN_RATE))
      form.set('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav')
      form.set('response_format', 'json')
      form.set('language', language)
      if (prompt) form.set('prompt', prompt)
      let response: Response
      try {
        response = await fetch(`${getEndpoint()}/inference`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS)
        })
      } catch (error) {
        throw new Error('Your Whisper server isn’t answering. Check that it’s running.', { cause: error })
      }
      const body = (await response.json()) as { text?: string; error?: string }
      if (!response.ok || body.text === undefined) {
        throw new Error(body.error ?? `Whisper answered with HTTP ${response.status}`)
      }
      return body.text
    }
  }
}
