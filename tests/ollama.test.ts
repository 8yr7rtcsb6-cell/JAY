import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { isModelName } from '@shared/models'
import type { DownloadEvent } from '@shared/types'
import { createModelDownloads } from '../src/main/assistant/downloads'
import { createOllamaProvider } from '../src/main/assistant/providers/ollama'
import { ProviderError, type ChatProvider } from '../src/main/assistant/providers/types'

let server: Server | undefined
afterEach(() => server?.close())

async function answering(...lines: object[]): Promise<ChatProvider> {
  server = createServer((_, response) => {
    response.end(lines.map((line) => JSON.stringify(line)).join('\n'))
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return createOllamaProvider(() => ({
    ...DEFAULT_SETTINGS,
    endpoint: `http://127.0.0.1:${port}`
  }))
}

describe('ollama', () => {
  it('only offers models that chat on this computer', async () => {
    const provider = await answering({
      models: [
        { name: 'embed', capabilities: ['embedding'] },
        { name: 'big:cloud', remote_host: 'https://ollama.com', capabilities: ['completion'] },
        { name: 'local', capabilities: ['completion'] },
        { name: 'eyes', capabilities: ['completion', 'vision'] },
        { name: 'from-old-ollama' }
      ]
    })
    expect(await provider.status()).toEqual({
      online: true,
      models: ['local', 'eyes', 'from-old-ollama'],
      cloud: [],
      vision: ['eyes'],
      activeModel: 'local'
    })
  })

  it('asks older versions of Ollama which models can look at pictures', async () => {
    const provider = await answering({ models: [{ name: 'old' }], capabilities: ['completion', 'vision'] })
    expect((await provider.status()).vision).toEqual(['old'])
  })

  it('sends pictures along and makes room for them', async () => {
    let body: Record<string, unknown> = {}
    const provider = await answering({ message: { content: 'A cup.' }, done: true })
    server?.on('request', (request) => {
      let text = ''
      request.on('data', (part) => (text += part)).on('end', () => (body = JSON.parse(text) as Record<string, unknown>))
    })
    const turns = [{ role: 'user' as const, content: 'What?', images: ['/9j/AA=='] }]
    await Array.fromAsync(provider.stream({ model: 'eyes', system: 's', turns, signal: new AbortController().signal }))
    expect(body['messages']).toEqual([{ role: 'system', content: 's' }, ...turns])
    expect(body['options']).toEqual({ num_ctx: 8192 })
  })

  it('adds up the files of a download', async () => {
    const provider = await answering(
      { status: 'pulling manifest' },
      { digest: 'a', total: 100 },
      { digest: 'a', total: 100, completed: 100 },
      { digest: 'b', total: 50, completed: 25 },
      { status: 'success' }
    )
    const seen = await Array.fromAsync(provider.pull('m', new AbortController().signal))
    expect(seen.at(-1)).toEqual({ completed: 125, total: 150 })
  })

  it('reports a failed download', async () => {
    const provider = await answering({ error: 'pull model manifest: file does not exist' })
    const events: DownloadEvent[] = []
    await createModelDownloads(provider).start('nope', (event) => events.push(event))
    expect(events).toEqual([
      { model: 'nope', type: 'error', message: 'pull model manifest: file does not exist' }
    ])
  })
})

describe('a connection that fails', () => {
  const read = async (answer: (response: ServerResponse) => void, use: 'stream' | 'pull' = 'stream'): Promise<{ text: string; message: string }> => {
    server = createServer((_, response) => answer(response))
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const provider = createOllamaProvider(() => ({ ...DEFAULT_SETTINGS, endpoint: `http://127.0.0.1:${port}` }))
    const signal = new AbortController().signal
    let text = ''
    try {
      if (use === 'pull') for await (const _ of provider.pull('m', signal)) text += '.'
      else for await (const part of provider.stream({ model: 'm', system: '', turns: [], signal })) text += part
      return { text, message: '' }
    } catch (error) {
      return { text, message: error instanceof ProviderError ? error.message : `raw: ${String(error)}` }
    }
  }
  const half = '{"message":{"content":"Half an"}}\n'

  it('never lets half an answer pass for a whole one', async () => {
    // Ended early, cut off, and rubbish in the middle.
    expect(await read((response) => response.end(half))).toMatchObject({ text: 'Half an', message: expect.stringContaining('isn’t complete') })
    expect(await read((response) => response.write(half, () => response.destroy()))).toMatchObject({ message: expect.stringContaining('isn’t complete') })
    expect(await read((response) => response.end(`${half}<html>`))).toMatchObject({ text: 'Half an', message: expect.stringContaining('isn’t complete') })
    expect(await read((response) => response.end(`${half}{"message":{"content":""},"done":true}`))).toEqual({ text: 'Half an', message: '' })
  })

  it('doesn’t call a download finished that broke off', async () => {
    const part = '{"status":"pulling","digest":"a","total":10,"completed":5}\n'
    expect((await read((response) => response.end(part), 'pull')).message).toContain('isn’t complete')
    expect((await read((response) => response.end(`${part}{"status":"success"}`), 'pull')).message).toBe('')
  })
})

it('makes room for long prompts only when a reply length is given', async () => {
  const bodies: Record<string, unknown>[] = []
  server = createServer(async (request, response) => {
    bodies.push(JSON.parse((await request.toArray()).join('')) as Record<string, unknown>)
    response.end('{"message":{"content":"ok"},"done":true}')
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const provider = createOllamaProvider(() => ({ ...DEFAULT_SETTINGS, endpoint: `http://127.0.0.1:${port}` }))
  const base = { model: 'm', system: 's', signal: new AbortController().signal }
  const ask = (content: string, limit = {}): Promise<string[]> =>
    Array.fromAsync(provider.stream({ ...base, turns: [{ role: 'user', content }], ...limit }))
  await ask('hi')
  await ask('hi', { maxTokens: 4096 })
  await ask('x'.repeat(30_000), { maxTokens: 4096, think: false })
  expect(bodies.map(({ think }) => think)).toEqual([undefined, undefined, false])
  expect(bodies.map(({ options }) => options)).toEqual([
    undefined,
    { num_ctx: 8192, num_predict: 4096 },
    { num_ctx: 16384, num_predict: 4096 }
  ])
})

it('accepts library names and refuses cloud models', () => {
  for (const name of ['qwen3:4b', 'mistral', 'user/model:latest']) expect(isModelName(name)).toBe(true)
  for (const name of ['', 'a b', '../x y', 'gpt-oss:120b-cloud', 'glm:cloud']) {
    expect(isModelName(name)).toBe(false)
  }
})
