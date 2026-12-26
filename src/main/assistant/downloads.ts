import type { DownloadEvent } from '@shared/types'
import type { ChatProvider } from './providers/types'

const REPORT_EVERY_MS = 200

export interface ModelDownloads {
  /** Resolves when the download ends, however it ends. */
  start: (model: string, emit: (event: DownloadEvent) => void) => Promise<void>
  /** Ollama keeps what it has, so starting again continues from there. */
  cancel: () => void
}

/** Runs one model download at a time. */
export function createModelDownloads(provider: ChatProvider): ModelDownloads {
  let running: AbortController | null = null

  return {
    async start(model, emit) {
      if (running) throw new Error('Another model is still downloading')
      const controller = new AbortController()
      running = controller
      let reportedAt = 0
      try {
        for await (const progress of provider.pull(model, controller.signal)) {
          if (Date.now() - reportedAt < REPORT_EVERY_MS) continue
          reportedAt = Date.now()
          emit({ model, type: 'progress', ...progress })
        }
        emit({ model, type: 'done' })
      } catch (error) {
        if (controller.signal.aborted) emit({ model, type: 'cancelled' })
        else {
          const message = error instanceof Error ? error.message : 'The download failed.'
          emit({ model, type: 'error', message })
        }
      } finally {
        running = null
      }
    },
    cancel: () => running?.abort()
  }
}
