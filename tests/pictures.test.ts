import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { AssistantEvent, AssistantRequest, ChatTurn, Message, ProviderStatus, Settings } from '@shared/types'
import { createAssistant } from '../src/main/assistant/assistant'
import { createRouter } from '../src/main/assistant/providers/router'
import { ProviderError, type ChatProvider } from '../src/main/assistant/providers/types'
import type { Cloud } from '../src/main/cloud/cloud'
import { pictureTokens } from '../src/main/cloud/pricing'
import { parseAssistantRequest, parseSettingsPatch } from '../src/main/ipc/validate'
import { PARSERS } from '../src/main/services/collections'
import { toTurns } from '../src/renderer/src/lib/history'
import { noComputer } from './noComputer'
import { destinationOf, viewerFor } from '../src/renderer/src/lib/viewer'

const CLAUDE = 'anthropic::m'
const GPT = 'openai::m'
const JPEG = '/9j/4AAQSkZJRg=='
const OLD = '/9j/OLDER'
const STATUS: ProviderStatus = {
  online: true,
  models: ['text', 'eyes'],
  cloud: [CLAUDE, GPT],
  vision: ['eyes', CLAUDE, GPT],
  activeModel: 'text'
}

interface Sent {
  model: string
  system: string
  turns: ChatTurn[]
}

/** Runs one message and returns every request that left the assistant. */
async function run(
  request: Partial<AssistantRequest>,
  options: { settings?: Partial<Settings>; status?: Partial<ProviderStatus>; limited?: string[] } = {}
): Promise<{ sent: Sent[]; events: AssistantEvent[] }> {
  const settings = { ...DEFAULT_SETTINGS, mode: 'smart' as const, ...options.settings }
  const sent: Sent[] = []
  const events: AssistantEvent[] = []
  const provider: ChatProvider = {
    status: async () => ({ ...STATUS, ...options.status }),
    pull: async function* () {},
    stream: async function* ({ model, system, turns }) {
      sent.push({ model, system, turns })
      if (options.limited?.includes(model)) throw new ProviderError('limit', 'Limit reached.')
      yield 'A cup.'
    }
  }
  const systemPrompt = (_: string, { looking }: { looking: boolean }): string => (looking ? 'looking' : 'plain')
  await createAssistant({ provider, skills: [], computer: noComputer, systemPrompt, settings: () => settings, priceOf: () => null }).send(
    { requestId: 'r', turns: [{ role: 'user', content: 'What is this?', images: [JPEG] }], ...request },
    (event) => events.push(event)
  )
  return { sent, events }
}

const pictures = (sent: Sent[]): string[] => sent.flatMap(({ model, turns }) => turns.flatMap(({ images = [] }) => images.map((image) => `${model} ${image}`)))

describe('who sees a picture', () => {
  it('shows it to the model the user allowed, whatever else Smart Mode may use', async () => {
    const smart = { ...DEFAULT_SETTINGS.smart, pinned: GPT, authorised: [GPT, CLAUDE] }
    const { sent } = await run({ viewer: CLAUDE }, { settings: { smart } })
    expect(pictures(sent)).toEqual([`${CLAUDE} ${JPEG}`])
    expect(sent[0]?.system).toBe('looking')
  })

  it('sends nothing without permission', async () => {
    const { sent, events } = await run({})
    expect(sent).toEqual([])
    expect(events.at(-1)).toMatchObject({ type: 'error' })
  })

  it.each(['text', 'anthropic::gone'])('refuses %s, which can’t look', async (viewer) => {
    const { sent, events } = await run({ viewer })
    expect(sent).toEqual([])
    expect(events.at(-1)).toMatchObject({ type: 'error' })
  })

  it('never falls back to another service', async () => {
    const smart = { ...DEFAULT_SETTINGS.smart, authorised: [GPT, CLAUDE], fallback: 'authorised' as const }
    const { sent } = await run({ viewer: CLAUDE }, { settings: { smart }, limited: [CLAUDE] })
    expect(sent.map(({ model }) => model)).toEqual([CLAUDE, 'eyes'])
  })

  it('doesn’t fall back to an Ollama server elsewhere', async () => {
    const settings = { endpoint: 'http://192.168.1.5:11434' }
    const { sent, events } = await run({ viewer: CLAUDE }, { settings, limited: [CLAUDE] })
    expect(sent.map(({ model }) => model)).toEqual([CLAUDE])
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'limit' })
  })

  it('keeps an earlier picture from any service, also the one that saw it', async () => {
    const turns: ChatTurn[] = [
      { role: 'user', content: 'What is this?', images: [OLD] },
      { role: 'assistant', content: 'A cup.' },
      { role: 'user', content: 'Which colour?' }
    ]
    const pinned = (id: string): Partial<Settings> => ({ smart: { ...DEFAULT_SETTINGS.smart, pinned: id } })
    const later = await run({ turns, viewer: CLAUDE }, { settings: pinned(CLAUDE), status: { activeModel: CLAUDE } })
    expect(later.sent.map(({ model }) => model)).toEqual([CLAUDE])
    expect(pictures(later.sent)).toEqual([])
    expect(later.sent[0]?.turns[0]?.content).toContain('You can’t see it')

    const local = await run({ turns }, { settings: pinned('eyes'), status: { activeModel: 'eyes' } })
    expect(pictures(local.sent)).toEqual([`eyes ${OLD}`])

    const elsewhere = { ...pinned('eyes'), endpoint: 'http://192.168.1.5:11434' }
    expect(pictures((await run({ turns }, { settings: elsewhere, status: { activeModel: 'eyes' } })).sent)).toEqual([])
  })

  it('only sends the new picture when an older one is in the chat too', async () => {
    const turns: ChatTurn[] = [
      { role: 'user', content: 'This?', images: [OLD] },
      { role: 'assistant', content: 'A cup.' },
      { role: 'user', content: 'And this?', images: [JPEG] }
    ]
    expect(pictures((await run({ turns, viewer: CLAUDE })).sent)).toEqual([`${CLAUDE} ${JPEG}`])
  })

  it('offers no paid model in Eco Mode', async () => {
    const provider = { status: async () => ({ ...STATUS, cloud: [], vision: ['eyes'] }) } as unknown as ChatProvider
    const cloud = { models: () => [CLAUDE], vision: () => [CLAUDE] } as unknown as Cloud
    const vision = async (mode: Settings['mode']): Promise<string[]> =>
      (await createRouter(provider, cloud, () => ({ ...DEFAULT_SETTINGS, mode })).status()).vision
    expect(await vision('eco')).toEqual(['eyes'])
    expect(await vision('smart')).toEqual(['eyes', CLAUDE])
  })
})

describe('who the interface suggests', () => {
  const at = (endpoint: string): Pick<Settings, 'endpoint'> => ({ endpoint })
  const here = at(DEFAULT_SETTINGS.endpoint)
  const away = at('http://192.168.1.5:11434')

  it('suggests only a model on this computer', () => {
    expect(viewerFor('', here, STATUS)).toBe('eyes')
    expect(viewerFor('', here, { ...STATUS, vision: [CLAUDE] })).toBe('')
    expect(viewerFor('', away, STATUS)).toBe('')
    expect(viewerFor(CLAUDE, here, STATUS)).toBe(CLAUDE)
    expect(viewerFor('gone', here, { ...STATUS, vision: [CLAUDE] })).toBe('')
  })

  it('says where a picture goes', () => {
    expect(destinationOf('eyes', here)).toBeNull()
    expect(destinationOf('eyes', away)).toBe('192.168.1.5:11434')
    expect(destinationOf(CLAUDE, here)).toBe('Anthropic')
  })
})

describe('picture data', () => {
  const request = (images: unknown, role = 'user'): unknown => ({
    requestId: 'r',
    viewer: 'eyes',
    turns: [{ role, content: 'Hi', images }, { role: 'user', content: 'Hi' }]
  })

  it('accepts JPEG and nothing else', () => {
    expect(parseAssistantRequest(request([JPEG]))).toMatchObject({ viewer: 'eyes', turns: [{ images: [JPEG] }, {}] })
    for (const bad of ['iVBORw0KGgo=', `data:image/jpeg;base64,${JPEG}`, 'https://example.com/a.jpg', `/9j/${'A'.repeat(3_000_001)}`, 7]) {
      expect(() => parseAssistantRequest(request([bad]))).toThrow()
    }
    expect(() => parseAssistantRequest(request(Array(5).fill(JPEG)))).toThrow()
    expect(() => parseAssistantRequest(request([JPEG], 'assistant'))).toThrow()
  })

  it('checks a picture of the largest size quickly', () => {
    const start = performance.now()
    parseAssistantRequest(request([`/9j/${'A'.repeat(2_999_996)}`]))
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('sends only the latest pictures of a chat', () => {
    const message = (content: string, pictures?: string[]): Message => ({ id: content, role: 'user', content, ...(pictures ? { pictures } : {}) })
    const reply: Message = { id: 'a', role: 'assistant', content: 'Yes', source: 'model' }
    const turns = toTurns([message('one', ['1']), reply, message('two', ['2']), reply, message('three')], (ids) => ids)
    expect(turns.map(({ images }) => images)).toEqual([undefined, undefined, ['2'], undefined, undefined])
  })

  it('saves that there was a picture, not the picture', () => {
    const saved = PARSERS.conversations({
      id: 'c',
      title: 'T',
      updatedAt: 1,
      messages: [{ id: 'm', role: 'user', content: 'Hi', pictures: ['p1', JPEG.repeat(9)], images: [JPEG] }]
    })
    expect(JSON.stringify(saved)).toContain('"pictures":["p1"]')
    expect(JSON.stringify(saved)).not.toContain('/9j/')
  })

  it('checks camera settings', () => {
    expect(parseSettingsPatch({ cameraResolution: '1080p', cameraMirrored: false })).toEqual({ cameraResolution: '1080p', cameraMirrored: false })
    expect(parseSettingsPatch({ cameraResolution: '8K', cameraMirrored: 'yes' })).toEqual({})
  })

  it('counts pictures generously for the limits', () => {
    expect(pictureTokens('gpt-4o-mini')).toBeGreaterThan(60_000)
    expect(pictureTokens('claude-opus-5-6')).toBeLessThan(10_000)
  })
})
