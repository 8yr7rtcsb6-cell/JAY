import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/defaults'
import { createRouter } from '../src/main/assistant/providers/router'
import type { ChatProvider, QuestionSpend } from '../src/main/assistant/providers/types'
import { createAdapters } from '../src/main/cloud/adapters'
import { createCloud, type Cloud } from '../src/main/cloud/cloud'
import { createCloudConfig } from '../src/main/cloud/config'
import { bundledPrice, costOf, planReply } from '../src/main/cloud/pricing'
import type { CloudAdapter, CloudRequest, ListedModel } from '../src/main/cloud/types'
import { createRequestLog } from '../src/main/cloud/requests'
import { createUsageStore } from '../src/main/cloud/usage'
import { createVault, type Cipher } from '../src/main/cloud/vault'
import { parseCloudChange } from '../src/main/ipc/validate'
import { plainFile, testSeal } from './safe'

const KEY = `sk-ant-api03-${'s3cret'.repeat(8)}`
const MODEL: ListedModel = { id: 'm', label: 'M', price: { input: 1, output: 10 } }

/** Turns text around, so a test can tell sealed from plain. */
const flip = (text: string): string => [...text].reverse().join('')
const cipher = (secure: boolean): Cipher => ({
  isSecure: async () => secure,
  seal: async (text) => Buffer.from(flip(text)),
  open: async (sealed) => flip(sealed.toString())
})

let folder = ''
let clipboard = ''
let now = new Date(2026, 11, 25)
let requests: CloudRequest[] = []
let models: ListedModel[] = [MODEL]
let stream: CloudAdapter['stream']

async function open(secure = true, key = 7): Promise<Cloud> {
  const fake: CloudAdapter = {
    keyPattern: /^sk-ant-/,
    keyHint: 'It starts with sk-ant-.',
    listModels: async () => models,
    stream: (request) => {
      requests.push(request)
      return stream(request)
    }
  }
  return createCloud({
    adapters: { ...createAdapters(), anthropic: fake, openai: fake },
    vault: await createVault(plainFile(join(folder, 'credentials.json')), cipher(secure), testSeal(key)),
    config: await createCloudConfig(plainFile(join(folder, 'connections.json'))),
    usage: await createUsageStore(plainFile(join(folder, 'usage.json')), () => now),
    requests: await createRequestLog(plainFile(join(folder, 'requests.json')), () => now),
    clipboard: {
      read: async () => clipboard,
      clear: async () => {
        clipboard = ''
      }
    },
    mayConnect: () => !localOnly
  })
}

const NO_CAPS = { perQuestion: null, perDay: null, perMinute: null }

let localOnly = false

async function connected(limit: number | null = 10): Promise<Cloud> {
  const cloud = await open()
  clipboard = KEY
  await cloud.connect('anthropic')
  await cloud.change({ type: 'models', provider: 'anthropic', enabled: models.map(({ id }) => id) })
  await cloud.change({ type: 'limit', provider: 'anthropic', limit })
  await cloud.change({ type: 'caps', caps: NO_CAPS })
  return cloud
}

async function ask(cloud: Cloud, signal = new AbortController().signal, provider = 'anthropic', spend?: QuestionSpend): Promise<string> {
  let text = ''
  const turns = [{ role: 'user' as const, content: 'Hi' }]
  for await (const part of cloud.stream({ model: `${provider}::m`, system: '', turns, signal, ...(spend ? { spend } : {}) })) text += part
  return text
}

const everythingOnDisk = async (): Promise<string> => {
  const files = await readdir(folder)
  return (await Promise.all(files.map((file) => readFile(join(folder, file), 'utf8')))).join('\n')
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'jay-cloud-'))
  clipboard = ''
  now = new Date(2026, 11, 25)
  requests = []
  models = [MODEL]
  stream = async function* ({ onUsage }) {
    yield 'Hello'
    onUsage({ input: 1_000, cached: 0, cacheWrite: 0, output: 100_000 }) // $1.001
  }
})
// Usage is saved in the background, so a file can still appear while the folder is being removed.
afterEach(() => rm(folder, { recursive: true, maxRetries: 5 }))

describe('API keys', () => {
  it('are sealed on disk, private to the user, and gone from the clipboard', async () => {
    const cloud = await connected()
    const saved = await everythingOnDisk()
    // Even the credential store only gets it sealed.
    expect(saved).not.toContain(Buffer.from(flip(KEY)).toString('base64'))
    expect(saved).not.toContain(KEY)
    expect(saved).not.toContain(Buffer.from(KEY).toString('base64'))
    if (process.platform !== 'win32') {
      expect((await stat(join(folder, 'credentials.json'))).mode & 0o777).toBe(0o600)
    }
    expect(clipboard).toBe('')
    expect(JSON.stringify(await cloud.state())).not.toContain('s3cret')

    await ask(await open())
    expect(requests[0]?.key).toBe(KEY)
  })

  it('are sealed with the account’s key also without a credential store, and open for nobody else', async () => {
    const cloud = await open(false)
    clipboard = KEY
    expect((await cloud.connect('anthropic')).ok).toBe(true)
    expect(await everythingOnDisk()).not.toMatch(/s3cret|terc3s/)
    await cloud.change({ type: 'models', provider: 'anthropic', enabled: ['m'] })
    await cloud.change({ type: 'limit', provider: 'anthropic', limit: 10 })
    await ask(await open(false))
    expect(requests[0]?.key).toBe(KEY)
    await expect(open(false, 8).then((other) => ask(other))).rejects.toThrow()
    expect(requests).toHaveLength(1)
  })

  it('refuses a clipboard that holds something else, without repeating or clearing it', async () => {
    clipboard = 'my diary'
    const result = await (await open()).connect('anthropic')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('doesn’t hold a Claude key. It starts with sk-ant-.')
    expect(JSON.stringify(result)).not.toContain('diary')
    expect(clipboard).toBe('my diary')
  })

  it('disappear on disconnect', async () => {
    const cloud = await connected()
    await cloud.disconnect('anthropic')
    expect(await everythingOnDisk()).not.toContain(Buffer.from(flip(KEY)).toString('base64'))
    expect(cloud.models()).toEqual([])
    await expect(ask(cloud)).rejects.toThrow()
  })
})

describe('usage and limits', () => {
  it('counts tokens and money per month', async () => {
    const cloud = await connected()
    await ask(cloud)
    await ask(cloud)
    now = new Date(2027, 0, 1)
    await ask(cloud)
    const { usage } = await (await open()).state()
    expect(usage.map(({ month, requests: count }) => [month, count])).toEqual([['2027-01', 1], ['2026-12', 2]])
    expect(usage[1]?.cost).toBeCloseTo(2.002)
  })

  it('stops at the limit and starts again next month', async () => {
    const cloud = await connected(1)
    await ask(cloud)
    await expect(ask(cloud)).rejects.toThrow('could go over your monthly Claude limit')
    expect(requests).toHaveLength(1)
    now = new Date(2027, 0, 1)
    expect(await ask(cloud)).toBe('Hello')
  })

  it('shortens a reply to what is left', async () => {
    const cloud = await connected(0.05)
    await ask(cloud)
    // $0.05 buys just under 5,000 output tokens at $10 per million.
    expect(requests[0]?.maxTokens).toBeGreaterThan(4_900)
    expect(requests[0]?.maxTokens).toBeLessThan(5_000)
  })

  it('counts replies that are still running', async () => {
    const cloud = await connected(0.2)
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    stream = async function* () {
      await gate
      yield 'done'
    }
    const first = ask(cloud)
    const second = ask(cloud)
    await expect.poll(() => requests.length).toBe(2)
    await expect(ask(cloud)).rejects.toThrow('could go over')
    const promised = requests.reduce((sum, { maxTokens }) => sum + (maxTokens * 10) / 1e6, 0)
    expect(promised).toBeLessThanOrEqual(0.2)
    release()
    await Promise.all([first, second])
  })

  it('applies the total limit across services', async () => {
    const cloud = await connected(null)
    clipboard = KEY
    await cloud.connect('openai')
    await cloud.change({ type: 'models', provider: 'openai', enabled: ['m'] })
    await cloud.change({ type: 'limit', provider: null, limit: 1 })
    await ask(cloud)
    await expect(ask(cloud, undefined, 'openai')).rejects.toThrow('your total monthly limit')
  })

  it('won’t guess the price of an unknown model while a limit applies', async () => {
    models = [{ id: 'm', label: 'M' }]
    const cloud = await connected(5)
    await expect(ask(cloud)).rejects.toThrow('I don’t know what m costs')
    await cloud.change({ type: 'price', provider: 'anthropic', model: 'm', price: { input: 1, output: 1 } })
    expect(await ask(cloud)).toBe('Hello')
    await cloud.change({ type: 'price', provider: 'anthropic', model: 'm', price: null })
    await cloud.change({ type: 'limit', provider: 'anthropic', limit: null })
    await ask(cloud)
    expect((await cloud.state()).usage[0]).toMatchObject({ requests: 2, unpriced: 1 })
  })

  it('counts a stopped reply, but not one that was refused', async () => {
    const cloud = await connected()
    const controller = new AbortController()
    stream = async function* () {
      yield 'some text'
      controller.abort()
      throw controller.signal.reason
    }
    await expect(ask(cloud, controller.signal)).rejects.toThrow()
    expect((await cloud.state()).usage[0]).toMatchObject({ requests: 1, estimated: 1, outputTokens: 3 })
    // The Claude SDK ends a stopped stream without an error, having reported one output token.
    const quiet = new AbortController()
    stream = async function* ({ onUsage }) {
      onUsage({ input: 10, cached: 0, cacheWrite: 0, output: 1 })
      yield 'some text'
      quiet.abort()
    }
    await ask(cloud, quiet.signal)
    expect((await cloud.state()).usage[0]).toMatchObject({ requests: 2, estimated: 2, outputTokens: 6 })
    stream = async function* () {
      throw new Error('HTTP 401')
    }
    await expect(ask(cloud)).rejects.toThrow('HTTP 401')
    expect((await cloud.state()).usage[0]?.requests).toBe(2)
  })
})

describe('pictures', () => {
  it('knows which models can look, and leaves out the ones it isn’t sure about', async () => {
    models = [{ ...MODEL, vision: true }, { ...MODEL, id: 'blind', vision: false }, { ...MODEL, id: 'unknown' }, { ...MODEL, id: 'claude-opus-5-6' }]
    const cloud = await connected()
    expect(cloud.vision()).toEqual(['anthropic::m', 'anthropic::claude-opus-5-6'])
  })

  it('counts a picture against the limit before sending', async () => {
    const cloud = await connected(0.004)
    const signal = new AbortController().signal
    const turns = [{ role: 'user' as const, content: 'Hi', images: ['/9j/AA=='] }]
    const reply = cloud.stream({ model: 'anthropic::m', system: '', turns, signal })
    await expect(Array.fromAsync(reply)).rejects.toMatchObject({ code: 'limit' })
    expect(requests).toHaveLength(0)
  })
})

describe('prices', () => {
  it('knows current models, with or without a date or “latest”', () => {
    expect(bundledPrice('anthropic', 'claude-opus-5-6')).toMatchObject({ input: 4, output: 20 })
    expect(bundledPrice('xai', 'grok-4.7')).toEqual(bundledPrice('xai', 'grok-4.7-latest'))
    expect(bundledPrice('openai', 'gpt-unknown')).toBeNull()
  })

  it('charges cached input and long prompts at their own rates', () => {
    const price = { input: 2, output: 10, cached: 0.2, long: { over: 1000, input: 4, output: 20 } }
    expect(costOf(price, { input: 1000, cached: 500, cacheWrite: 0, output: 100 })).toBeCloseTo(0.0021)
    expect(costOf(price, { input: 2000, cached: 0, cacheWrite: 0, output: 100 })).toBeCloseTo(0.01)
  })

  it('never plans more than what is left', () => {
    const price = { input: 1, output: 10 }
    expect(planReply(price, 1000, 16_000, 100)?.maxTokens).toBe(16_000)
    expect(planReply(price, 1000, 16_000, 0.05)?.reserve).toBeLessThanOrEqual(0.05)
    expect(planReply(price, 1000, 16_000, 0.005)).toBeNull()
    expect(planReply(price, 1000, 16_000, 0)).toBeNull()
    expect(planReply({ input: 0, output: 0 }, 1000, 16_000, 0)).toEqual({ maxTokens: 16_000, reserve: 0 })
    expect(planReply({ input: 0, output: 0 }, 1000, 16_000, 1)?.reserve).toBe(0)
  })
})

describe('routing', () => {
  const local: ChatProvider = {
    status: async () => ({ online: false, models: [], cloud: [], vision: [], activeModel: null }),
    stream: async function* () {
      yield 'local'
    },
    pull: async function* () {}
  }

  it('starts with limits and refuses more requests than allowed, also after a restart', async () => {
    expect((await (await open()).state()).caps).toEqual({ perQuestion: 1, perDay: 200, perMinute: 20 })
    const cloud = await connected(null)
    await cloud.change({ type: 'caps', caps: { ...NO_CAPS, perMinute: 2, perDay: 3 } })
    await ask(cloud)
    await ask(cloud)
    await expect(ask(cloud)).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('one minute') })
    now = new Date(now.getTime() + 61_000)
    await ask(cloud)
    now = new Date(now.getTime() + 61_000)
    await expect.poll(async () => (await (await open()).state()).requestsToday).toBe(3)
    await expect(ask(await open())).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('daily limit') })
    expect(requests).toHaveLength(3)
    now = new Date(2026, 11, 26)
    expect(await ask(cloud)).toBe('Hello')
  })

  it('keeps one question within its own limit, across services', async () => {
    const cloud = await connected(null)
    clipboard = KEY
    await cloud.connect('openai')
    await cloud.change({ type: 'models', provider: 'openai', enabled: ['m'] })
    await cloud.change({ type: 'limit', provider: 'openai', limit: null })
    await cloud.change({ type: 'caps', caps: { ...NO_CAPS, perQuestion: 0.5 } })
    const spend = { spent: 0 }
    await ask(cloud, undefined, 'anthropic', spend)
    expect(spend.spent).toBeCloseTo(1.001)
    await expect(ask(cloud, undefined, 'openai', spend)).rejects.toMatchObject({ code: 'limit' })
    expect(await ask(cloud, undefined, 'openai', { spent: 0 })).toBe('Hello')
  })

  it('refuses paid models in Eco Mode, whoever asks', async () => {
    const cloud = await connected()
    const router = createRouter(local, cloud, () => ({ ...DEFAULT_SETTINGS, mode: 'eco' }))
    expect((await router.status()).cloud).toEqual([])
    const turns = [{ role: 'user' as const, content: 'Hi' }]
    expect(() => router.stream({ model: 'anthropic::m', system: '', turns, signal: new AbortController().signal })).toThrow('Eco Mode')
    expect(requests).toHaveLength(0)
  })

  it('uses a cloud model only when it was picked or authorised', async () => {
    const cloud = await connected()
    const status = (pinned: string, authorised: string[] = []): Promise<{ activeModel: string | null }> =>
      createRouter(local, cloud, () => ({
        ...DEFAULT_SETTINGS,
        mode: 'smart',
        smart: { pinned, authorised, fallback: 'local' }
      })).status()
    expect((await status('')).activeModel).toBeNull()
    expect((await status('anthropic::m')).activeModel).toBe('anthropic::m')
    expect((await status('anthropic::gone')).activeModel).toBeNull()
    expect((await status('', ['anthropic::m'])).activeModel).toBe('anthropic::m')
  })

  it('rejects malformed changes', () => {
    expect(() => parseCloudChange({ type: 'limit', provider: 'nope', limit: 1 })).toThrow()
    expect(() => parseCloudChange({ type: 'limit', provider: null, limit: -1 })).toThrow()
    expect(() => parseCloudChange({ type: 'limit', provider: null, limit: Number.NaN })).toThrow()
    expect(parseCloudChange({ type: 'limit', provider: null, limit: null })).toEqual({
      type: 'limit', provider: null, limit: null
    })
  })
})
