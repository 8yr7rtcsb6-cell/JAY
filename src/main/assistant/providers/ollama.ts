import type { ProviderStatus, Settings } from '@shared/types'
import { estimateTokens } from '../tokens'
import { readNdjson } from './ndjson'
import { ProviderError, type ChatProvider, type PullProgress } from './types'

const STATUS_TIMEOUT_MS = 2500
/** Fixed sizes, because Ollama reloads a model whenever its context changes. */
const CONTEXT_SIZES = [8_192, 16_384, 32_768]
/** Generous for one picture of the size JAY sends, in tokens. */
const PICTURE_TOKENS = 2_000
const REPLY_ROOM = 4_096

interface InstalledModel {
  name: string
  /** Set when the model runs on another computer, such as Ollama's cloud. */
  remote_host?: string
  digest?: string
  /** Missing on older versions of Ollama. */
  capabilities?: string[]
}

interface TagsResponse {
  models?: InstalledModel[]
}

interface PullChunk {
  status?: string
  digest?: string
  total?: number
  completed?: number
}

interface ChatChunk {
  message?: { content?: string }
  /** Only the last piece of a reply has this. */
  done?: boolean
}

/** Leaves out cloud models, which would send chats away, and models that only make embeddings. */
const canChatLocally = ({ remote_host, capabilities }: InstalledModel): boolean =>
  !remote_host && (!capabilities || capabilities.includes('completion'))

/**
 * Room for the prompt plus the reply. Ollama's default can be as small as 4096 tokens,
 * and it silently drops the start of anything longer.
 */
function contextFor(prompt: string, pictures: number, maxTokens?: number, roomy?: true): { options?: object } {
  if (!maxTokens && !pictures && !roomy) return {}
  const needed = estimateTokens(prompt) + pictures * PICTURE_TOKENS + (maxTokens ?? REPLY_ROOM)
  const size = CONTEXT_SIZES.find((entry) => entry >= needed) ?? CONTEXT_SIZES.at(-1)
  return { options: { num_ctx: size, ...(maxTokens ? { num_predict: maxTokens } : {}) } }
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error ?? `Ollama answered with HTTP ${response.status}`
}

/** Ollama ended, or was closed, before it was done. Half an answer must never pass for a whole one. */
const brokenOff = (): ProviderError => new ProviderError('failed', 'Ollama stopped before it was done, so this isn’t complete. It may have run out of memory or been closed. Try again.')

/** Talks to Ollama's HTTP API. https://docs.ollama.com/api */
export function createOllamaProvider(getSettings: () => Settings): ChatProvider {
  /** Sends a request and yields each JSON line of the answer. */
  async function* post(path: string, body: object, signal: AbortSignal): AsyncGenerator<unknown> {
    const { endpoint } = getSettings()
    let response: Response
    try {
      response = await fetch(`${endpoint}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal
      })
    } catch (error) {
      if (signal.aborted) throw error
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null
      if (cause && 'code' in cause && cause.code === 'UND_ERR_HEADERS_TIMEOUT') {
        throw new ProviderError('failed', 'Ollama didn’t begin to answer within five minutes. This model may be too large for this computer. Try a smaller one.')
      }
      throw new ProviderError('offline', `Could not reach Ollama at ${endpoint}.`)
    }
    if (!response.ok || !response.body) {
      throw new ProviderError('failed', await readError(response))
    }
    try {
      for await (const chunk of readNdjson(response.body)) {
        const { error } = chunk as { error?: string }
        if (error) throw new ProviderError('failed', error)
        yield chunk
      }
    } catch (error) {
      if (signal.aborted || error instanceof ProviderError) throw error
      throw brokenOff()
    }
  }

  const seeing = new Map<string, boolean>()

  /** Older versions of Ollama only tell what a model can do when asked about that model. */
  async function canSee(endpoint: string, { name, digest, capabilities }: InstalledModel): Promise<boolean> {
    if (capabilities) return capabilities.includes('vision')
    const key = `${endpoint} ${name} ${digest}`
    const known = seeing.get(key)
    if (known !== undefined) return known
    try {
      const response = await fetch(`${endpoint}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name }),
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS)
      })
      if (!response.ok) return false
      const details = (await response.json()) as Pick<InstalledModel, 'capabilities'>
      const sees = details.capabilities?.includes('vision') ?? false
      seeing.set(key, sees)
      return sees
    } catch {
      return false
    }
  }

  return {
    async status(): Promise<ProviderStatus> {
      const { endpoint, model } = getSettings()
      try {
        const response = await fetch(`${endpoint}/api/tags`, {
          signal: AbortSignal.timeout(STATUS_TIMEOUT_MS)
        })
        if (!response.ok) return { online: false, models: [], cloud: [], vision: [], activeModel: null }
        const body = (await response.json()) as TagsResponse
        const installed = (body.models ?? []).filter(canChatLocally)
        const models = installed.map((entry) => entry.name)
        const seeing = await Promise.all(installed.map((entry) => canSee(endpoint, entry)))
        const vision = models.filter((_, index) => seeing[index])
        const activeModel = models.includes(model) ? model : (models[0] ?? null)
        return { online: true, models, cloud: [], vision, activeModel }
      } catch {
        return { online: false, models: [], cloud: [], vision: [], activeModel: null }
      }
    },

    async *stream({ model, system, turns, signal, maxTokens, think, format, roomy }) {
      const messages = [{ role: 'system', content: system }, ...turns]
      const prompt = messages.map(({ content }) => content).join('\n')
      const pictures = turns.reduce((sum, { images = [] }) => sum + images.length, 0)
      const { options } = contextFor(prompt, pictures, maxTokens, roomy)
      // Numbers have to be right, not varied.
      const all = format ? { ...options, temperature: 0 } : options
      const body = { model, messages, stream: true, ...(all ? { options: all } : {}), ...(think === false ? { think } : {}), ...(format ? { format } : {}) }
      let ended = false
      for await (const chunk of post('/api/chat', body, signal)) {
        const { message, done } = chunk as ChatChunk
        if (message?.content) yield message.content
        ended = done === true
      }
      if (!ended && !signal.aborted) throw brokenOff()
    },

    async *pull(model, signal) {
      // A model is several files, and each reports its own progress.
      const files = new Map<string, PullProgress>()
      let ended = false
      for await (const chunk of post('/api/pull', { model, stream: true }, signal)) {
        const { status, digest, total, completed = 0 } = chunk as PullChunk
        ended = status === 'success'
        if (!digest || !total) continue
        files.set(digest, { completed, total })
        const all = [...files.values()]
        yield {
          completed: all.reduce((sum, file) => sum + file.completed, 0),
          total: all.reduce((sum, file) => sum + file.total, 0)
        }
      }
      if (!ended && !signal.aborted) throw brokenOff()
    }
  }
}
