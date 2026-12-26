import { brokenOff, declined, httpError, lengthNote } from './errors'
import { errorDetail, readSse, request, type Fetch } from './http'
import type { CloudAdapter } from './types'

const NAME = 'Gemini'
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const NOT_CHAT = /image|tts|audio|robotics|computer-use|embedding|live|omni|lyria|veo|genie/

interface ModelsPage {
  models?: {
    name: string
    displayName?: string
    outputTokenLimit?: number
    supportedGenerationMethods?: string[]
  }[]
}

interface GeminiChunk {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] }
    finishReason?: string
  }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: {
    promptTokenCount?: number
    cachedContentTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
  }
  error?: unknown
}

const DECLINED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'])

export function createGeminiAdapter(fetch: Fetch): CloudAdapter {
  // A header, because keys in addresses end up in logs.
  const headers = (key: string): Record<string, string> => ({ 'x-goog-api-key': key })

  return {
    keyPattern: /^(AIza[\w-]{30,60}|AQ\.[\w.-]{20,300})$/,
    keyHint: 'It starts with AIza or AQ.',

    async listModels(key, signal) {
      const url = `${BASE_URL}/models?pageSize=1000`
      const response = await request(url, { fetch, name: NAME, key, headers: headers(key), signal })
      const { models = [] } = (await response.json()) as ModelsPage
      return models
        .filter(
          ({ name, supportedGenerationMethods }) =>
            supportedGenerationMethods?.includes('generateContent') && !NOT_CHAT.test(name)
        )
        .map(({ name, displayName, outputTokenLimit }) => {
          const id = name.replace(/^models\//, '')
          return {
            id,
            label: displayName ?? id,
            ...(outputTokenLimit ? { maxOutput: outputTokenLimit } : {})
          }
        })
    },

    async *stream({ key, model, system, turns, maxTokens, signal, onUsage }) {
      const url = `${BASE_URL}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
      const response = await request(url, {
        fetch,
        name: NAME,
        key,
        headers: headers(key),
        signal,
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map(({ role, content, images = [] }) => ({
            role: role === 'assistant' ? 'model' : 'user',
            parts: [
              ...images.map((data) => ({ inlineData: { mimeType: 'image/jpeg', data } })),
              { text: content }
            ]
          })),
          generationConfig: { maxOutputTokens: maxTokens }
        }
      })
      if (!response.body) return
      let hasText = false
      let finish = ''
      for await (const event of readSse(response.body, { name: NAME, signal })) {
        const { candidates, promptFeedback, usageMetadata, error } = event as GeminiChunk
        if (error) throw httpError(NAME, 500, errorDetail(event), key)
        if (usageMetadata) {
          const { candidatesTokenCount = 0, thoughtsTokenCount = 0 } = usageMetadata
          onUsage({
            input: usageMetadata.promptTokenCount ?? 0,
            cached: usageMetadata.cachedContentTokenCount ?? 0,
            cacheWrite: 0,
            output: candidatesTokenCount + thoughtsTokenCount
          })
        }
        if (promptFeedback?.blockReason) throw declined(NAME)
        const candidate = candidates?.[0]
        for (const { text, thought } of candidate?.content?.parts ?? []) {
          if (!text || thought) continue
          hasText = true
          yield text
        }
        finish = candidate?.finishReason ?? finish
      }
      if (!finish && !signal.aborted) throw brokenOff(NAME)
      if (DECLINED.has(finish)) throw declined(NAME)
      if (finish === 'MAX_TOKENS') yield lengthNote(NAME, hasText)
    }
  }
}
