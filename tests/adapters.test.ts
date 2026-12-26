import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAdapters } from '../src/main/cloud/adapters'
import { redact } from '../src/main/cloud/errors'
import type { CloudRequest, TokenUsage } from '../src/main/cloud/types'

const adapters = createAdapters()

const KEYS = {
  anthropic: `sk-ant-api03-${'a'.repeat(40)}`,
  openai: `sk-proj-${'b'.repeat(40)}`,
  google: `AIza${'c'.repeat(35)}`,
  xai: `xai-${'d'.repeat(40)}`,
  deepseek: `sk-${'e'.repeat(32)}`,
  mistral: 'f'.repeat(32),
  groq: `gsk_${'g'.repeat(40)}`,
  openrouter: `sk-or-v1-${'h'.repeat(40)}`
}

interface Call {
  url: string
  headers: Headers
  redirect: string | undefined
  body: Record<string, unknown>
}

/** Answers every request with `reply` and notes what was asked. */
function mockFetch(reply: () => Response): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit = {}) => {
    calls.push({
      url: String(url),
      headers: new Headers(init.headers),
      redirect: init.redirect,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    })
    return reply()
  })
  return calls
}

/** Sends server-sent events in chunks of seven bytes, because real ones split anywhere too. */
function sse(events: object[], named = false): Response {
  const text = events
    .map((event) => {
      const name = named && 'type' in event ? `event: ${String(event.type)}\n` : ''
      return `${name}data: ${JSON.stringify(event)}\n\n`
    })
    .join('')
  const bytes = new TextEncoder().encode(named ? text : `${text}data: [DONE]\n\n`)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7))
      controller.close()
    }
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

async function collect(id: keyof typeof adapters): Promise<{ text: string; usage: TokenUsage | undefined }> {
  let usage: TokenUsage | undefined
  const request: CloudRequest = {
    key: KEYS[id],
    model: 'some-model',
    system: 'Be JAY',
    turns: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Again' }
    ],
    maxTokens: 500,
    signal: new AbortController().signal,
    onUsage: (next) => (usage = next)
  }
  let text = ''
  for await (const part of adapters[id].stream(request)) text += part
  return { text, usage }
}

const claudeEvents = (stop: string): object[] => [
  {
    type: 'message_start',
    message: {
      id: 'm', type: 'message', role: 'assistant', model: 'some-model', content: [], stop_reason: null,
      usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 1 }
    }
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Héllo' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 40 } },
  { type: 'message_stop' }
]

afterEach(() => vi.unstubAllGlobals())

describe('cloud adapters', () => {
  it('sends a picture in each service’s own format', async () => {
    const send = async (id: keyof typeof adapters): Promise<string> => {
      const calls = mockFetch(() => new Response('{}', { status: 500 }))
      const turns = [{ role: 'user' as const, content: 'What?', images: ['/9j/AA=='] }]
      const signal = new AbortController().signal
      const reply = adapters[id].stream({ key: KEYS[id], model: 'm', system: '', turns, maxTokens: 9, signal, onUsage: () => {} })
      await Array.fromAsync(reply).catch(() => undefined)
      return JSON.stringify(calls[0]?.body)
    }
    expect(await send('anthropic')).toContain('{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"/9j/AA=="}},{"type":"text","text":"What?"}')
    expect(await send('google')).toContain('{"inlineData":{"mimeType":"image/jpeg","data":"/9j/AA=="}},{"text":"What?"}')
    for (const id of ['openai', 'xai', 'mistral', 'groq', 'openrouter'] as const) {
      expect(await send(id)).toContain('{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,/9j/AA=="}},{"type":"text","text":"What?"}')
    }
  })

  it.each(Object.keys(KEYS) as (keyof typeof KEYS)[])('says so when a reply from %s breaks off', async (id) => {
    const first = {
      anthropic: claudeEvents('end_turn').slice(0, 3),
      google: [{ candidates: [{ content: { parts: [{ text: 'Half' }] } }] }]
    } as Partial<Record<keyof typeof KEYS, object[]>>
    const events = first[id] ?? [{ choices: [{ delta: { content: 'Half' } }] }]
    // Ended early without a word, and torn off in the middle.
    mockFetch(() => sse(events, id === 'anthropic'))
    await expect(collect(id)).rejects.toThrow('isn’t complete')
    mockFetch(() => {
      const text = events.map((event) => `event: ${'type' in event ? String(event.type) : 'x'}\ndata: ${JSON.stringify(event)}\n\n`).join('')
      let sent = false
      return new Response(new ReadableStream({
        pull(controller) {
          if (sent) controller.error(new TypeError('terminated'))
          else controller.enqueue(new TextEncoder().encode(text))
          sent = true
        }
      }), { headers: { 'Content-Type': 'text/event-stream' } })
    })
    await expect(collect(id)).rejects.toThrow('isn’t complete')
  })

  it('talks to Claude', async () => {
    const calls = mockFetch(() => sse(claudeEvents('end_turn'), true))
    expect(await collect('anthropic')).toEqual({
      text: 'Héllo',
      usage: { input: 17, cached: 5, cacheWrite: 2, output: 40 }
    })
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(calls[0]?.headers.get('authorization')).toBe(`Bearer ${KEYS.anthropic}`)
    expect(calls[0]?.redirect).toBe('error')
    expect(calls[0]?.body).toMatchObject({ system: 'Be JAY', max_tokens: 500, stream: true })
  })

  it('explains a refusal and a cut-off reply', async () => {
    mockFetch(() => sse(claudeEvents('refusal'), true))
    await expect(collect('anthropic')).rejects.toThrow('Claude declined')
    mockFetch(() => sse(claudeEvents('max_tokens'), true))
    expect((await collect('anthropic')).text).toMatch(/^Héllo\n\n\*This reply reached its length limit/)
  })

  it('talks to Gemini and keeps the key out of the address', async () => {
    const calls = mockFetch(() =>
      sse([
        { candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'Hel' }] } }] },
        {
          candidates: [{ content: { parts: [{ text: 'lo' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, thoughtsTokenCount: 20 }
        }
      ])
    )
    expect(await collect('google')).toEqual({
      text: 'Hello',
      usage: { input: 12, cached: 0, cacheWrite: 0, output: 23 }
    })
    expect(calls[0]?.url).not.toContain(KEYS.google)
    expect(calls[0]?.headers.get('x-goog-api-key')).toBe(KEYS.google)
    expect(calls[0]?.body['contents']).toMatchObject([{ role: 'user' }, { role: 'model' }, { role: 'user' }])
  })

  it.each([
    ['openai', 'https://api.openai.com/v1/chat/completions', 'max_completion_tokens', true],
    ['xai', 'https://api.x.ai/v1/chat/completions', 'max_completion_tokens', true],
    ['deepseek', 'https://api.deepseek.com/chat/completions', 'max_tokens', true],
    ['mistral', 'https://api.mistral.ai/v1/chat/completions', 'max_tokens', false],
    ['groq', 'https://api.groq.com/openai/v1/chat/completions', 'max_completion_tokens', true],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'max_tokens', false]
  ] as const)('talks to %s', async (id, url, tokenField, streamOptions) => {
    const calls = mockFetch(() =>
      sse([
        { choices: [{ delta: { content: 'Hel' } }] },
        { choices: [{ delta: { content: [{ type: 'thinking' }, { type: 'text', text: 'lo' }] } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
        // Reasoning only shows up in the total here, as with Grok.
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 42 } }
      ])
    )
    expect(await collect(id)).toEqual({
      text: 'Hello',
      usage: { input: 10, cached: 0, cacheWrite: 0, output: 32 }
    })
    expect(calls[0]?.url).toBe(url)
    expect(calls[0]?.headers.get('authorization')).toBe(`Bearer ${KEYS[id]}`)
    expect(calls[0]?.redirect).toBe('error')
    expect(calls[0]?.body[tokenField]).toBe(500)
    expect('stream_options' in (calls[0]?.body ?? {})).toBe(streamOptions)
  })

  it('checks an OpenRouter key before the public model list and reads its prices', async () => {
    const calls = mockFetch(() =>
      Response.json({
        data: [
          { id: 'a/b', name: 'B', architecture: { output_modalities: ['text'] }, pricing: { prompt: '0.000002', completion: '0.00001' } },
          { id: 'router', architecture: { output_modalities: ['text'] }, pricing: { prompt: '-1', completion: '-1' } },
          { id: 'draws', architecture: { output_modalities: ['image'] } }
        ]
      })
    )
    const models = await adapters.openrouter.listModels(KEYS.openrouter, new AbortController().signal)
    expect(calls.map(({ url }) => url.replace('https://openrouter.ai/api/v1', ''))).toEqual(['/key', '/models'])
    expect(models).toEqual([
      { id: 'a/b', label: 'B', price: { input: 2, output: 10 } },
      { id: 'router', label: 'router' }
    ])
  })

  it('accepts only its own kind of key', () => {
    for (const id of Object.keys(KEYS) as (keyof typeof KEYS)[]) {
      expect(adapters[id].keyPattern.test(KEYS[id]), id).toBe(true)
      expect(adapters[id].keyPattern.test('correct horse battery staple'), id).toBe(false)
    }
    expect(adapters.openai.keyPattern.test(KEYS.anthropic)).toBe(false)
    expect(adapters.deepseek.keyPattern.test(KEYS.openrouter)).toBe(false)
  })

  it.each(Object.keys(KEYS) as (keyof typeof KEYS)[])('never repeats a %s key in an error', async (id) => {
    const key = KEYS[id]
    for (const status of [400, 401, 403, 404, 418, 429]) {
      const error = { message: `Incorrect API key provided: ${key}, also ${key.slice(0, 9)}****${key.slice(-4)}` }
      mockFetch(() => Response.json({ error }, { status, headers: { 'x-should-retry': 'false' } }))
      for (const run of [() => collect(id), () => adapters[id].listModels(key, new AbortController().signal)]) {
        const failure: unknown = await run().catch((reason: unknown) => reason)
        expect(failure).toBeInstanceOf(Error)
        expect(String(failure)).not.toContain(key)
        expect(JSON.stringify(failure)).not.toContain(key)
      }
    }
  })

  it.each([
    ['openai', 401, { error: { message: 'Incorrect API key provided: sk-made****1234.' } }],
    ['google', 400, [{ error: { message: 'API key not valid. Please pass a valid API key.' } }]],
    ['xai', 400, { code: 'invalid-argument', error: 'Incorrect API key provided.' }],
    ['deepseek', 401, { error: { message: 'Authentication Fails, Your api key: ****1234 is invalid' } }],
    ['mistral', 401, { detail: 'Invalid API Key' }],
    ['groq', 401, { error: { message: 'Invalid API Key' } }]
  ] as const)('recognises how %s reports a wrong key', async (id, status, body) => {
    mockFetch(() => Response.json(body, { status }))
    await expect(collect(id)).rejects.toThrow('didn’t accept your API key')
  })

  it('hides keys that are partly masked', () => {
    expect(redact('Bad key sk-proj-abc***xyz.', '')).toBe('Bad key [key hidden]')
    expect(redact('Your api key: ****1234 is wrong', '')).toBe('Your api key: [key hidden] is wrong')
  })
})
