import type Anthropic from '@anthropic-ai/sdk'
import { ProviderError } from '../assistant/providers/types'
import { brokenOff, declined, httpError, lengthNote, unreachable } from './errors'
import { errorDetail, readFailure, type Fetch } from './http'
import type { ChatTurn } from '@shared/types'
import type { CloudAdapter, TokenUsage } from './types'

const NAME = 'Claude'

type Library = typeof Anthropic
/** Several hundred files, so they are only read once somebody uses Claude. */
const loadLibrary = async (): Promise<Library> => (await import('@anthropic-ai/sdk')).default

const createClient = (Library: Library, key: string, fetch: Fetch): Anthropic =>
  new Library({
    apiKey: key,
    // Set, so environment variables on this computer can't redirect the key or switch on logging.
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    logLevel: 'off',
    // A retry inside the library would slip past JAY's request limits.
    maxRetries: 0,
    fetch,
    fetchOptions: { redirect: 'error' }
  })

const toMessage = ({ role, content, images = [] }: ChatTurn): Anthropic.MessageParam => ({
  role,
  content:
    images.length === 0
      ? content
      : [
          ...images.map((data) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data }
          })),
          { type: 'text' as const, text: content }
        ]
})

function toProviderError(Library: Library, error: unknown, key: string, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason
  if (error instanceof Library.APIConnectionError) return unreachable(NAME, readFailure(error.cause).code)
  if (error instanceof Library.APIError) {
    return httpError(NAME, error.status ?? 500, errorDetail(error.error), key)
  }
  return error instanceof ProviderError ? error : brokenOff(NAME)
}

export function createAnthropicAdapter(fetch: Fetch): CloudAdapter {
  return {
    keyPattern: /^sk-ant-[\w-]{20,300}$/,
    keyHint: 'It starts with sk-ant-.',

    async listModels(key, signal) {
      const Library = await loadLibrary()
      try {
        const models = []
        for await (const model of createClient(Library, key, fetch).models.list({ limit: 1000 }, { signal })) {
          models.push({
            id: model.id,
            label: model.display_name,
            ...(model.max_tokens ? { maxOutput: model.max_tokens } : {}),
            ...(model.capabilities ? { vision: model.capabilities.image_input.supported } : {})
          })
        }
        return models
      } catch (error) {
        throw toProviderError(Library, error, key, signal)
      }
    },

    async *stream({ key, model, system, turns, maxTokens, signal, onUsage }) {
      const Library = await loadLibrary()
      let usage: TokenUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0 }
      let hasText = false
      let ended = false
      let begun = false
      try {
        const events = await createClient(Library, key, fetch).messages.create(
          { model, system, messages: turns.map(toMessage), max_tokens: maxTokens, stream: true },
          { signal }
        )
        begun = true
        for await (const event of events) {
          if (event.type === 'message_start') {
            const { input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens } =
              event.message.usage
            const cached = cache_read_input_tokens ?? 0
            const cacheWrite = cache_creation_input_tokens ?? 0
            usage = { input: input_tokens + cached + cacheWrite, cached, cacheWrite, output: output_tokens }
            onUsage(usage)
          } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            hasText = true
            yield event.delta.text
          } else if (event.type === 'message_delta') {
            usage = { ...usage, output: event.usage.output_tokens }
            onUsage(usage)
            const reason = event.delta.stop_reason
            ended = reason !== null
            if (reason === 'refusal') throw declined(NAME)
            if (reason === 'max_tokens' || reason === 'model_context_window_exceeded') {
              yield lengthNote(NAME, hasText)
            }
          }
        }
        if (!ended && !signal.aborted) throw brokenOff(NAME)
      } catch (error) {
        if (begun && !signal.aborted && error instanceof Library.APIConnectionError) throw brokenOff(NAME)
        throw toProviderError(Library, error, key, signal)
      }
    }
  }
}
