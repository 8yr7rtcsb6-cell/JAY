import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { AssistantEvent, ChatTurn, LimitFallback, ModelPrice, ProviderStatus, Settings } from '@shared/types'
import { createAssistant } from '../src/main/assistant/assistant'
import { ProviderError } from '../src/main/assistant/providers/types'
import { attemptsFrom, rank, readNeed, type Candidate, type Need } from '../src/main/assistant/smart'
import { httpError } from '../src/main/cloud/errors'
import { parseCloudChange, parseSettingsPatch } from '../src/main/ipc/validate'
import { createSettingsStore } from '../src/main/services/settings'
import { toContext } from '../src/renderer/src/lib/history'
import { noComputer } from './noComputer'
import { reachOf } from '../src/renderer/src/lib/modes'
import { plainFile } from './safe'

const CLAUDE = 'anthropic::claude-opus-5-6'
const HAIKU = 'anthropic::claude-haiku-5-5'
const GPT = 'openai::gpt-6'
const PRICES: Record<string, ModelPrice> = {
  [CLAUDE]: { input: 4, output: 20 },
  [HAIKU]: { input: 0.1, output: 0.5 },
  [GPT]: { input: 3, output: 15 }
}
const user = (content: string): ChatTurn => ({ role: 'user', content })

describe('reading a question', () => {
  it.each<[string, Need]>([
    ['Hi, how are you?', { task: 'everyday', level: 1 }],
    ['What is the capital of Peru?', { task: 'everyday', level: 1 }],
    ['Why does this Python function return None?', { task: 'coding', level: 2 }],
    ['Refactor this TypeScript class into small functions', { task: 'coding', level: 3 }],
    ['Write an email to my landlord about the heating', { task: 'writing', level: 2 }],
    ['Prove that there are infinitely many primes', { task: 'reasoning', level: 3 }],
    ['x'.repeat(1_300), { task: 'everyday', level: 3 }]
  ])('%s', (text, need) => expect(readNeed([user(text)])).toEqual(need))

  it('treats a short follow-up like the question before it', () => {
    const turns = [user('Fix this SQL query'), { role: 'assistant' as const, content: 'Done' }, user('And now shorter?')]
    expect(readNeed(turns).task).toBe('coding')
  })
})

describe('choosing a model', () => {
  const all: Candidate[] = [
    { id: 'qwen3:4b', price: null },
    ...[CLAUDE, HAIKU, GPT].map((id) => ({ id, price: PRICES[id] ?? null }))
  ]
  const best = (level: 1 | 2 | 3, from = all): string | undefined => rank({ task: 'everyday', level }, from)[0]

  it('takes the cheapest that is strong enough', () => {
    expect([best(1), best(2), best(3)]).toEqual(['qwen3:4b', HAIKU, GPT])
    expect(best(3, all.slice(0, 1))).toBe('qwen3:4b')
    expect(best(2, [{ id: 'big:70b', price: null }, ...all])).toBe('big:70b')
  })

  it('prefers a coding model for code, and otherwise the user’s own order', () => {
    const local = ['qwen3:4b', 'qwen2.5-coder:7b'].map((id) => ({ id, price: null }))
    expect(rank({ task: 'coding', level: 2 }, local)[0]).toBe('qwen2.5-coder:7b')
    expect(rank({ task: 'writing', level: 2 }, local)[0]).toBe('qwen3:4b')
  })

  it('falls back only as far as the user allows, once per service', () => {
    const ranked = [CLAUDE, HAIKU, GPT, 'one', 'two']
    expect(attemptsFrom(CLAUDE, ranked, 'none')).toEqual([CLAUDE])
    expect(attemptsFrom(CLAUDE, ranked, 'local')).toEqual([CLAUDE, 'one'])
    expect(attemptsFrom(CLAUDE, ranked, 'authorised')).toEqual([CLAUDE, GPT, 'one'])
    expect(attemptsFrom('one', ranked, 'authorised')).toEqual(['one'])
  })
})

describe('Smart Mode', () => {
  const STATUS: ProviderStatus = { online: true, models: ['qwen3:4b'], cloud: [CLAUDE, GPT, HAIKU], vision: [], activeModel: 'qwen3:4b' }
  const HARD = 'Refactor this TypeScript class'

  async function run(
    question: string,
    smart: Partial<Settings['smart']>,
    fail: (model: string) => Error | null = () => null,
    late = false
  ): Promise<{ asked: string[]; events: AssistantEvent[] }> {
    const asked: string[] = []
    const events: AssistantEvent[] = []
    const settings: Settings = { ...DEFAULT_SETTINGS, mode: 'smart', smart: { ...DEFAULT_SETTINGS.smart, ...smart } }
    await createAssistant({
      skills: [],
      computer: noComputer,
      systemPrompt: () => '',
      settings: () => settings,
      priceOf: (model) => PRICES[model] ?? null,
      provider: {
        status: async () => ({ ...STATUS, activeModel: smart.pinned || STATUS.activeModel }),
        pull: async function* () {},
        stream: async function* ({ model }) {
          asked.push(model)
          if (late) yield 'half'
          const error = fail(model)
          if (error) throw error
          yield 'ok'
        }
      }
    }).send({ requestId: 'r', turns: [user(question)] }, (event) => events.push(event))
    return { asked, events }
  }
  const limit = (model: string): Error | null => (model.includes('::') ? new ProviderError('limit', `${model} full`) : null)

  it('uses a paid model only when it is authorised', async () => {
    expect((await run(HARD, {})).asked).toEqual(['qwen3:4b'])
    expect((await run(HARD, { authorised: [CLAUDE] })).asked).toEqual([CLAUDE])
    expect((await run('Hi!', { authorised: [CLAUDE] })).asked).toEqual(['qwen3:4b'])
    expect((await run('Hi!', { pinned: CLAUDE })).asked).toEqual([CLAUDE])
  })

  it.each<[LimitFallback, string[], string]>([
    ['local', [GPT, 'qwen3:4b'], 'done'],
    ['authorised', [GPT, CLAUDE, 'qwen3:4b'], 'done'],
    ['none', [GPT], 'error']
  ])('at a limit with fallback %s', async (fallback, expected, end) => {
    const { asked, events } = await run(HARD, { authorised: [CLAUDE, GPT], fallback }, limit)
    expect(asked).toEqual(expected)
    expect(events.at(-1)?.type).toBe(end)
    if (end === 'done') expect(events.at(-3)).toMatchObject({ note: 'A limit stopped ChatGPT, so another model took over' })
    else expect(events.at(-1)).toMatchObject({ code: 'limit' })
  })

  it('does not switch for other problems, or halfway through a reply', async () => {
    expect((await run(HARD, { authorised: [GPT] }, () => new ProviderError('failed', 'down'))).asked).toEqual([GPT])
    expect((await run(HARD, { authorised: [GPT] }, limit, true)).asked).toEqual([GPT])
  })
})

it('recognises a used-up account in every form', () => {
  const code = (status: number, detail: string): string => httpError('X', status, detail, 'key').code
  expect(code(429, 'slow down')).toBe('limit')
  expect(code(402, '')).toBe('limit')
  expect(code(400, 'Your credit balance is too low to access the Anthropic API.')).toBe('limit')
  expect(code(403, 'Your team has used all available credits or reached its monthly spending limit.')).toBe('limit')
  expect(code(400, 'max_tokens is too large')).toBe('failed')
  expect(code(401, 'insufficient credit')).toBe('connection')
})

describe('settings', () => {
  it('accepts only known modes and paid models', () => {
    expect(parseSettingsPatch({ mode: 'turbo' })).toEqual({})
    expect(parseSettingsPatch({ mode: 'smart', smart: { authorised: [CLAUDE, 'qwen3:4b', 5], fallback: 'x' } })).toEqual({
      mode: 'smart',
      smart: { pinned: '', authorised: [CLAUDE], fallback: 'local' }
    })
    const caps = { perQuestion: 0.5, perDay: 10, perMinute: null }
    expect(parseCloudChange({ type: 'caps', caps })).toEqual({ type: 'caps', caps })
    for (const bad of [{ ...caps, perDay: 1.5 }, { ...caps, perQuestion: -1 }, { ...caps, perMinute: undefined }]) {
      expect(() => parseCloudChange({ type: 'caps', caps: bad })).toThrow()
    }
  })

  it('starts in Eco Mode, but keeps a paid model someone already used', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'jay-settings-'))
    const path = join(folder, 'settings.json')
    expect((await createSettingsStore(plainFile(path))).get().mode).toBe('eco')
    await writeFile(path, JSON.stringify({ model: CLAUDE }))
    expect((await createSettingsStore(plainFile(path))).get()).toMatchObject({ mode: 'smart', model: '', smart: { pinned: CLAUDE, authorised: [] } })
    await rm(folder, { recursive: true })
  })

  it('says which companies a message can reach', () => {
    const provider: ProviderStatus = { online: true, models: ['one'], cloud: [CLAUDE, GPT], vision: [], activeModel: 'one' }
    const smart = { pinned: '', authorised: [CLAUDE, GPT], fallback: 'local' as const }
    const settings: Settings = { ...DEFAULT_SETTINGS, mode: 'smart', smart }
    expect(reachOf(settings, provider)).toEqual({ companies: ['Anthropic', 'OpenAI'], always: false })
    expect(reachOf({ ...settings, smart: { ...smart, pinned: GPT } }, provider)).toEqual({ companies: ['OpenAI'], always: true })
    expect(reachOf({ ...settings, mode: 'eco' }, provider).companies).toEqual([])
  })
})

it('keeps the latest messages as context', () => {
  const turns = [user('a'.repeat(50)), { role: 'assistant' as const, content: 'yes' }, user('no')]
  expect(toContext(turns, 30)).toBe('JAY: yes\n\nUser: no')
  expect(toContext(turns, 500)).toContain('aaa')
  expect(toContext([], 10)).toBe('')
})
