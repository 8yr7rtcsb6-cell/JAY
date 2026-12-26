import {
  CLOUD_PROVIDERS,
  cloudModelId,
  findProvider,
  parseCloudModel,
  type CloudProviderId
} from '@shared/providers'
import { LOCAL_ONLY } from '@shared/endpoint'
import type { CloudChange, CloudCheck, CloudState, ModelPrice } from '@shared/types'
import { ProviderError, type ChatRequest, type QuestionSpend } from '../assistant/providers/types'
import { estimateTokens } from '../assistant/tokens'
import type { CloudConfigStore } from './config'
import { redact } from './errors'
import {
  canSee,
  costOf,
  MAX_REPLY_TOKENS,
  pictureTokens,
  planReply,
  PRICES_DATE,
  resolvePrice
} from './pricing'
import type { RequestLog } from './requests'
import type { CloudAdapter, ListedModel, TokenUsage } from './types'
import type { UsageStore } from './usage'
import type { Vault } from './vault'

const CHECK_TIMEOUT_MS = 20_000

export interface KeySource {
  /** The key the user just copied. */
  read: () => Promise<string>
  /** Called once the key is stored, so it doesn't stay on the clipboard. */
  clear: (key: string) => Promise<void>
}

interface Dependencies {
  adapters: Record<CloudProviderId, CloudAdapter>
  vault: Vault
  config: CloudConfigStore
  usage: UsageStore
  requests: RequestLog
  clipboard: KeySource
  /** False in local-only mode. */
  mayConnect: () => boolean
  /** Why JAY's administrator doesn't let this service be used, or null. */
  blocked?: (id: CloudProviderId) => string | null
}

export interface Cloud {
  /** Everything the interface may know. Keys are not part of it. */
  state: () => Promise<CloudState>
  /** Takes the key from the clipboard, checks it with the provider and stores it. */
  connect: (id: CloudProviderId) => Promise<CloudCheck>
  test: (id: CloudProviderId) => Promise<CloudCheck>
  disconnect: (id: CloudProviderId) => Promise<CloudState>
  change: (change: CloudChange) => Promise<CloudState>
  /** Full ids of the models that can be used right now. */
  models: () => string[]
  /** Those that can look at pictures. */
  vision: () => string[]
  /** Null when the model is gone or its price is unknown. */
  priceOf: (fullId: string) => ModelPrice | null
  stream: (request: ChatRequest) => AsyncIterable<string>
}

const nameOf = (id: CloudProviderId): string => findProvider(id)?.name ?? id

export function createCloud({ adapters, vault, config, usage, requests, clipboard, mayConnect, blocked = () => null }: Dependencies): Cloud {
  /** Money set aside for replies that are still running, so several at once can't pass a limit. */
  const reserved = new Map<symbol, { id: CloudProviderId; amount: number; spend: QuestionSpend }>()

  const state = async (): Promise<CloudState> => {
    const { providers, totalLimit, caps } = config.get()
    return {
      pricesDate: PRICES_DATE,
      totalLimit,
      caps,
      requestsToday: requests.today(),
      usage: usage.rows(),
      providers: CLOUD_PROVIDERS.map(({ id }) => {
        const { models, enabled, limit, prices } = providers[id]
        return {
          id,
          connected: vault.has(id),
          blocked: blocked(id),
          limit,
          enabled,
          models: models.map((model) => {
            const price = resolvePrice(id, model, prices[model.id])
            return {
              id: model.id,
              label: model.label,
              price: price ? { input: price.input, output: price.output } : null,
              ownPrice: prices[model.id] !== undefined
            }
          })
        }
      })
    }
  }

  const getKey = async (id: CloudProviderId): Promise<string> => {
    let key: string | null
    try {
      key = await vault.get(id)
    } catch {
      throw new ProviderError(
        'connection',
        `Your computer wouldn’t unlock the ${nameOf(id)} key. Unlock your keychain, or paste the key again.`
      )
    }
    if (!key) throw new ProviderError('connection', `${nameOf(id)} isn’t connected.`)
    return key
  }

  /** Runs a check and reports the outcome in words that are safe to show. */
  const check = async (id: CloudProviderId, run: () => Promise<string>, key = ''): Promise<CloudCheck> => {
    try {
      if (!mayConnect()) throw new Error(LOCAL_ONLY)
      const reason = blocked(id)
      if (reason) throw new Error(reason)
      const message = await run()
      return { ok: true, message, state: await state() }
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === 'TimeoutError'
      const message = timedOut
        ? `${nameOf(id)} took too long to answer. Try again in a moment.`
        : redact(error instanceof Error ? error.message : 'Something went wrong.', key)
      return { ok: false, message, state: await state() }
    }
  }

  const fetchModels = async (id: CloudProviderId, key: string): Promise<string> => {
    const startedAt = performance.now()
    const models = await adapters[id].listModels(key, AbortSignal.timeout(CHECK_TIMEOUT_MS))
    const milliseconds = Math.round(performance.now() - startedAt)
    const offered = new Set(models.map((model) => model.id))
    const enabled = config.get().providers[id].enabled.filter((model) => offered.has(model))
    await config.setProvider(id, { models, enabled })
    const count = `${models.length} chat ${models.length === 1 ? 'model' : 'models'}`
    return `The key works. ${count} available, answered in ${milliseconds} ms.`
  }

  const connect = async (id: CloudProviderId): Promise<CloudCheck> => {
    // Before the clipboard is read, because the key couldn't be checked.
    if (!mayConnect()) return { ok: false, message: LOCAL_ONLY, state: await state() }
    const reason = blocked(id)
    if (reason) return { ok: false, message: reason, state: await state() }
    const key = (await clipboard.read()).trim()
    const { keyPattern, keyHint } = adapters[id]
    if (!keyPattern.test(key)) {
      const message = `Your clipboard doesn’t hold a ${nameOf(id)} key. ${keyHint} Copy it, then try again.`
      return { ok: false, message, state: await state() }
    }
    return check(
      id,
      async () => {
        const message = await fetchModels(id, key)
        await vault.set(id, key)
        await clipboard.clear(key)
        return message
      },
      key
    )
  }

  const findModel = (id: CloudProviderId, model: string): ListedModel => {
    const { models, enabled } = config.get().providers[id]
    const found = models.find((entry) => entry.id === model)
    if (found && enabled.includes(model)) return found
    throw new ProviderError('connection', `${model} is no longer switched on for ${nameOf(id)}.`)
  }

  /** What may still be spent, in US dollars. Null when no limit applies. */
  const remaining = (
    id: CloudProviderId,
    spend: QuestionSpend
  ): { amount: number; whose: string } | null => {
    const { providers, totalLimit, caps } = config.get()
    const running = [...reserved.values()]
    const held = (entries: typeof running): number => entries.reduce((sum, { amount }) => sum + amount, 0)
    const left = []
    const { limit } = providers[id]
    if (limit !== null) {
      const own = held(running.filter((entry) => entry.id === id))
      left.push({ amount: limit - usage.spent(id) - own, whose: `your monthly ${nameOf(id)} limit` })
    }
    if (totalLimit !== null) {
      left.push({ amount: totalLimit - usage.spent() - held(running), whose: 'your total monthly limit' })
    }
    if (caps.perQuestion !== null) {
      const own = held(running.filter((entry) => entry.spend === spend))
      left.push({ amount: caps.perQuestion - spend.spent - own, whose: 'your limit per question' })
    }
    return left.sort((a, b) => a.amount - b.amount)[0] ?? null
  }

  async function* stream({
    model: fullId,
    system,
    turns,
    signal,
    maxTokens = MAX_REPLY_TOKENS,
    spend = { spent: 0 }
  }: ChatRequest): AsyncGenerator<string> {
    if (!mayConnect()) throw new ProviderError('failed', LOCAL_ONLY)
    const target = parseCloudModel(fullId)
    if (!target) throw new ProviderError('failed', `${fullId} is not a cloud model.`)
    const { id, name } = target.provider
    const reason = blocked(id)
    if (reason) throw new ProviderError('connection', reason)
    const model = findModel(id, target.model)
    const price = resolvePrice(id, model, config.get().providers[id].prices[model.id])
    const pictures = turns.reduce((sum, { images = [] }) => sum + images.length, 0)
    const inputEstimate =
      estimateTokens(system + turns.map(({ content }) => content).join('\n')) + pictures * pictureTokens(model.id)
    const cap = Math.min(maxTokens, model.maxOutput ?? Infinity, price?.maxOutput ?? Infinity)
    const key = await getKey(id)

    // Nothing is awaited between reading the limits and reserving from them.
    const full = requests.full(config.get().caps)
    if (full) {
      throw new ProviderError(
        'limit',
        full === 'perDay'
          ? 'You reached your daily limit for paid requests, so I didn’t send this. It starts again at midnight, or raise it in Connections.'
          : 'That’s more paid requests than you allow in one minute, so I didn’t send this. Wait a moment, or raise the limit in Connections.'
      )
    }
    const budget = remaining(id, spend)
    if (budget && !price) {
      throw new ProviderError(
        'connection',
        `I don’t know what ${model.id} costs, so I can’t keep to ${budget.whose}. Add its price in Connections, or remove the limit.`
      )
    }
    const plan = budget && price ? planReply(price, inputEstimate, cap, budget.amount) : null
    if (budget && !plan) {
      throw new ProviderError(
        'limit',
        `This reply could go over ${budget.whose}, so I didn’t send it. Raise the limit in Connections, or switch to a local model.`
      )
    }
    const ticket = Symbol(name)
    if (plan) reserved.set(ticket, { id, amount: plan.reserve, spend })
    requests.add()

    let reported: TokenUsage | null = null
    let text = ''
    let finished = false
    try {
      const reply = adapters[id].stream({
        key,
        model: model.id,
        system,
        turns,
        maxTokens: plan?.maxTokens ?? cap,
        signal,
        onUsage: (next) => (reported = next)
      })
      for await (const part of reply) {
        text += part
        yield part
      }
      // Some streams end quietly when they are stopped, with token counts that aren't final.
      finished = !signal.aborted
    } finally {
      reserved.delete(ticket)
      // A request that was refused outright costs nothing. One that was stopped halfway does.
      if (finished || reported || text || signal.aborted) {
        await recordReply(id, model.id, price, reported, { finished, text, inputEstimate, spend })
      }
    }
  }

  function recordReply(
    provider: CloudProviderId,
    model: string,
    price: ReturnType<typeof resolvePrice>,
    reported: TokenUsage | null,
    seen: { finished: boolean; text: string; inputEstimate: number; spend: QuestionSpend }
  ): Promise<void> {
    const estimated = !seen.finished || !reported
    const tokens: TokenUsage = {
      input: reported?.input || seen.inputEstimate,
      cached: reported?.cached ?? 0,
      cacheWrite: reported?.cacheWrite ?? 0,
      output: estimated
        ? Math.max(reported?.output ?? 0, estimateTokens(seen.text))
        : (reported?.output ?? 0)
    }
    const cost = reported?.cost ?? (price ? costOf(price, tokens) : null)
    // Added before anything is awaited, so the next request of this question already sees it.
    seen.spend.spent += cost ?? 0
    return usage.record({
      provider,
      model,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cost,
      estimated
    })
  }

  return {
    state,
    connect,
    test: async (id) => check(id, async () => fetchModels(id, await getKey(id))),
    async disconnect(id) {
      await vault.remove(id)
      await config.setProvider(id, { models: [], enabled: [] })
      return state()
    },
    async change(change) {
      switch (change.type) {
        case 'models': {
          const { models } = config.get().providers[change.provider]
          const enabled = models.map(({ id }) => id).filter((id) => change.enabled.includes(id))
          await config.setProvider(change.provider, { enabled })
          break
        }
        case 'limit':
          if (change.provider) await config.setProvider(change.provider, { limit: change.limit })
          else await config.setTotalLimit(change.limit)
          break
        case 'caps':
          await config.setCaps(change.caps)
          break
        case 'price': {
          const { [change.model]: _, ...others } = config.get().providers[change.provider].prices
          const prices = change.price ? { ...others, [change.model]: change.price } : others
          await config.setProvider(change.provider, { prices })
          break
        }
      }
      return state()
    },
    models: () =>
      CLOUD_PROVIDERS.filter(({ id }) => vault.has(id) && !blocked(id)).flatMap(({ id }) =>
        config.get().providers[id].enabled.map((model) => cloudModelId(id, model))
      ),
    vision: () =>
      CLOUD_PROVIDERS.filter(({ id }) => vault.has(id) && !blocked(id)).flatMap(({ id }) => {
        const { models, enabled } = config.get().providers[id]
        return models
          .filter((model) => enabled.includes(model.id) && canSee(id, model))
          .map((model) => cloudModelId(id, model.id))
      }),
    priceOf: (fullId) => {
      const target = parseCloudModel(fullId)
      if (!target) return null
      const { models, prices } = config.get().providers[target.provider.id]
      const model = models.find(({ id }) => id === target.model)
      const price = model && resolvePrice(target.provider.id, model, prices[model.id])
      return price ? { input: price.input, output: price.output } : null
    },
    stream
  }
}
