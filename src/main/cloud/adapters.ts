import type { CloudProviderId } from '@shared/providers'
import { createAnthropicAdapter } from './anthropic'
import { createGeminiAdapter } from './gemini'
import { nodeFetch, type Fetch } from './http'
import { createOpenAiCompatibleAdapter } from './openaiCompatible'
import type { CloudAdapter } from './types'

const INCLUDE_USAGE = { stream_options: { include_usage: true } }

export function createAdapters(fetch: Fetch = nodeFetch): Record<CloudProviderId, CloudAdapter> {
  return {
    anthropic: createAnthropicAdapter(fetch),
    openai: createOpenAiCompatibleAdapter(fetch, {
      name: 'ChatGPT',
      baseUrl: 'https://api.openai.com/v1',
      keyPattern: /^sk-(?!ant-|or-)[\w-]{20,300}$/,
      keyHint: 'It starts with sk-.',
      tokenField: 'max_completion_tokens',
      usageFields: INCLUDE_USAGE,
      // The list has everything OpenAI makes. Pro and Codex models need another API.
      isChatModel: ({ id }) =>
        /^(gpt-|chatgpt-|o\d)/.test(id) &&
        !/audio|realtime|image|tts|transcribe|search|instruct|codex|-pro|deep-research/.test(id)
    }),
    google: createGeminiAdapter(fetch),
    xai: createOpenAiCompatibleAdapter(fetch, {
      name: 'Grok',
      baseUrl: 'https://api.x.ai/v1',
      keyPattern: /^xai-[\w-]{20,300}$/,
      keyHint: 'It starts with xai-.',
      tokenField: 'max_completion_tokens',
      usageFields: INCLUDE_USAGE,
      isChatModel: ({ id }) => !/image|imagine|video|voice|multi-agent/.test(id)
    }),
    deepseek: createOpenAiCompatibleAdapter(fetch, {
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com',
      keyPattern: /^sk-(?!ant-|or-)[\w-]{20,300}$/,
      keyHint: 'It starts with sk-.',
      tokenField: 'max_tokens',
      usageFields: INCLUDE_USAGE,
      isChatModel: () => true
    }),
    mistral: createOpenAiCompatibleAdapter(fetch, {
      name: 'Mistral',
      baseUrl: 'https://api.mistral.ai/v1',
      keyPattern: /^[A-Za-z0-9]{32}$/,
      keyHint: 'It is 32 letters and digits.',
      tokenField: 'max_tokens',
      // Mistral always reports usage, and refuses fields it doesn't know.
      usageFields: {},
      isChatModel: ({ capabilities }) => capabilities?.completion_chat === true
    }),
    groq: createOpenAiCompatibleAdapter(fetch, {
      name: 'Groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      keyPattern: /^gsk_\w{20,300}$/,
      keyHint: 'It starts with gsk_.',
      tokenField: 'max_completion_tokens',
      usageFields: INCLUDE_USAGE,
      isChatModel: ({ id }) => !/whisper|tts|guard|orpheus/.test(id)
    }),
    openrouter: createOpenAiCompatibleAdapter(fetch, {
      name: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyPattern: /^sk-or-[\w-]{20,300}$/,
      keyHint: 'It starts with sk-or-.',
      tokenField: 'max_tokens',
      usageFields: { usage: { include: true } },
      isChatModel: ({ architecture }) =>
        architecture?.output_modalities?.join() === 'text',
      keyCheckPath: '/key'
    })
  }
}
