import type { ChatTurn } from '@shared/types'
import { brokenOff, declined, httpError, lengthNote } from './errors'
import { errorDetail, readSse, request, type Fetch } from './http'
import type { CloudAdapter, ListedModel, Rates, TokenUsage } from './types'

/** One entry of `GET /models`. Every provider adds its own extras. */
interface ModelEntry {
  id: string
  name?: string
  created?: number
  /** Mistral */
  capabilities?: { completion_chat?: boolean; vision?: boolean }
  /** Groq */
  max_completion_tokens?: number
  /** OpenRouter */
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string; input_cache_write?: string }
  top_provider?: { max_completion_tokens?: number | null }
}

interface UsageEntry {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null
  /** DeepSeek */
  prompt_cache_hit_tokens?: number
  /** OpenRouter: what the request cost, in US dollars. */
  cost?: number
}

interface ChatChunk {
  choices?: {
    delta?: { content?: string | { type?: string; text?: string }[] | null }
    finish_reason?: string | null
  }[]
  usage?: UsageEntry | null
  error?: unknown
}

interface Options {
  name: string
  baseUrl: string
  keyPattern: RegExp
  keyHint: string
  tokenField: 'max_tokens' | 'max_completion_tokens'
  /** Provider-specific fields that make the stream end with token counts. */
  usageFields: object
  isChatModel: (model: ModelEntry) => boolean
  /** A call that needs a valid key, for providers whose model list is public. */
  keyCheckPath?: string
}

const perMillion = (cost: string | undefined): number | undefined => {
  const value = Number(cost)
  // Routers that pick a model themselves use -1.
  return cost === undefined || !(value >= 0) ? undefined : value * 1e6
}

function readPrice({ pricing }: ModelEntry): Rates | undefined {
  const input = perMillion(pricing?.prompt)
  const output = perMillion(pricing?.completion)
  if (input === undefined || output === undefined) return undefined
  const cached = perMillion(pricing?.input_cache_read)
  const cacheWrite = perMillion(pricing?.input_cache_write)
  return {
    input,
    output,
    ...(cached === undefined ? {} : { cached }),
    ...(cacheWrite === undefined ? {} : { cacheWrite })
  }
}

function toListed(model: ModelEntry): ListedModel {
  const price = readPrice(model)
  const maxOutput = model.max_completion_tokens ?? model.top_provider?.max_completion_tokens
  const vision = model.capabilities?.vision ?? model.architecture?.input_modalities?.includes('image')
  return {
    id: model.id,
    label: model.name ?? model.id,
    ...(price ? { price } : {}),
    ...(maxOutput ? { maxOutput } : {}),
    ...(vision === undefined ? {} : { vision })
  }
}

const toMessage = ({ role, content, images = [] }: ChatTurn): object => ({
  role,
  content:
    images.length === 0
      ? content
      : [
          ...images.map((data) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } })),
          { type: 'text', text: content }
        ]
})

export function readUsage(usage: UsageEntry): TokenUsage {
  const { prompt_tokens: input = 0, completion_tokens = 0, total_tokens = 0 } = usage
  const details = usage.prompt_tokens_details
  return {
    input,
    cached: details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0,
    cacheWrite: details?.cache_write_tokens ?? 0,
    // Grok counts reasoning only in the total.
    output: Math.max(completion_tokens, total_tokens - input),
    ...(typeof usage.cost === 'number' ? { cost: usage.cost } : {})
  }
}

/** Mistral's reasoning models send a list of parts, of which only the text is the answer. */
function readText(content: string | { type?: string; text?: string }[] | null | undefined): string {
  if (!Array.isArray(content)) return content ?? ''
  return content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('')
}

/** For every service that speaks OpenAI's Chat Completions format. */
export function createOpenAiCompatibleAdapter(fetch: Fetch, options: Options): CloudAdapter {
  const { name, baseUrl } = options
  const headers = (key: string): Record<string, string> => ({ Authorization: `Bearer ${key}` })

  return {
    keyPattern: options.keyPattern,
    keyHint: options.keyHint,

    async listModels(key, signal) {
      const call = { fetch, name, key, headers: headers(key), signal }
      if (options.keyCheckPath) await request(`${baseUrl}${options.keyCheckPath}`, call)
      const response = await request(`${baseUrl}/models`, call)
      const { data = [] } = (await response.json()) as { data?: ModelEntry[] }
      return data
        .filter(options.isChatModel)
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
        .map(toListed)
    },

    async *stream({ key, model, system, turns, maxTokens, signal, onUsage }) {
      const response = await request(`${baseUrl}/chat/completions`, {
        fetch,
        name,
        key,
        headers: headers(key),
        signal,
        body: {
          model,
          messages: [{ role: 'system', content: system }, ...turns.map(toMessage)],
          stream: true,
          [options.tokenField]: maxTokens,
          ...options.usageFields
        }
      })
      if (!response.body) return
      let hasText = false
      let finish: string | null = null
      // Token counts arrive after the finish reason, so the stream is read to its end.
      for await (const event of readSse(response.body, { name, signal })) {
        const { choices, usage, error } = event as ChatChunk
        if (error) throw httpError(name, 500, errorDetail(event), key)
        if (usage) onUsage(readUsage(usage))
        const choice = choices?.[0]
        const text = readText(choice?.delta?.content)
        if (text) {
          hasText = true
          yield text
        }
        finish = choice?.finish_reason ?? finish
      }
      if (finish === null && !signal.aborted) throw brokenOff(name)
      if (finish === 'content_filter') throw declined(name)
      if (finish === 'length') yield lengthNote(name, hasText)
    }
  }
}
