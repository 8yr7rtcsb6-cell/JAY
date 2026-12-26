import { CLOUD_PROVIDERS, type CloudProviderId } from '@shared/providers'
import type { CloudCaps, ModelPrice } from '@shared/types'
import { isRecord } from '../services/guards'
import { createJsonFile } from '../services/jsonFile'
import type { ListedModel, Rates } from './types'

/** Where a new connection starts. People can change or remove it. */
const DEFAULT_LIMIT = 10
/** Roomy for daily use, tight enough to stop a runaway. A full council takes 12 requests. */
const DEFAULT_CAPS: CloudCaps = { perQuestion: 1, perDay: 200, perMinute: 20 }

export interface ProviderConfig {
  /** What the provider offered at the last check. */
  models: ListedModel[]
  /** Ids of the models the user wants to see in JAY. */
  enabled: string[]
  /** US dollars per month. Null means no limit. */
  limit: number | null
  /** The user's own prices, by model id. */
  prices: Record<string, ModelPrice>
}

export interface CloudConfig {
  totalLimit: number | null
  caps: CloudCaps
  providers: Record<CloudProviderId, ProviderConfig>
}

export interface CloudConfigStore {
  get: () => CloudConfig
  /** Changes one provider and saves. */
  setProvider: (id: CloudProviderId, patch: Partial<ProviderConfig>) => Promise<void>
  setTotalLimit: (limit: number | null) => Promise<void>
  setCaps: (caps: CloudCaps) => Promise<void>
}

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const parseLimit = (value: unknown, fallback: number | null): number | null =>
  value === null || isAmount(value) ? value : fallback

function parseRates(value: unknown): Rates | null {
  if (!isRecord(value)) return null
  const { input, output, cached, cacheWrite } = value
  if (!isAmount(input) || !isAmount(output)) return null
  return {
    input,
    output,
    ...(isAmount(cached) ? { cached } : {}),
    ...(isAmount(cacheWrite) ? { cacheWrite } : {})
  }
}

function parseModel(value: unknown): ListedModel | null {
  if (!isRecord(value)) return null
  const { id, label, maxOutput, vision } = value
  if (typeof id !== 'string' || typeof label !== 'string') return null
  const price = parseRates(value['price'])
  return {
    id,
    label,
    ...(price ? { price } : {}),
    ...(isAmount(maxOutput) && maxOutput > 0 ? { maxOutput } : {}),
    ...(typeof vision === 'boolean' ? { vision } : {})
  }
}

function parseProvider(value: unknown): ProviderConfig {
  const saved = isRecord(value) ? value : {}
  const models = Array.isArray(saved['models'])
    ? saved['models'].map(parseModel).filter((model) => model !== null)
    : []
  const prices: ProviderConfig['prices'] = {}
  for (const [model, price] of Object.entries(isRecord(saved['prices']) ? saved['prices'] : {})) {
    const rates = parseRates(price)
    if (rates) prices[model] = { input: rates.input, output: rates.output }
  }
  const enabled = Array.isArray(saved['enabled']) ? saved['enabled'] : []
  return {
    models,
    enabled: models.map(({ id }) => id).filter((id) => enabled.includes(id)),
    limit: parseLimit(saved['limit'], DEFAULT_LIMIT),
    prices
  }
}

/** Everything about connections except the keys, which live in the vault. */
export async function createCloudConfig(path: string): Promise<CloudConfigStore> {
  const file = createJsonFile(path)
  const saved = await file.read()
  const root = isRecord(saved) ? saved : {}
  const caps = isRecord(root['caps']) ? root['caps'] : {}
  const providers = isRecord(root['providers']) ? root['providers'] : {}
  let current: CloudConfig = {
    totalLimit: parseLimit(root['totalLimit'], null),
    caps: {
      perQuestion: parseLimit(caps['perQuestion'], DEFAULT_CAPS.perQuestion),
      perDay: parseLimit(caps['perDay'], DEFAULT_CAPS.perDay),
      perMinute: parseLimit(caps['perMinute'], DEFAULT_CAPS.perMinute)
    },
    providers: Object.fromEntries(
      CLOUD_PROVIDERS.map(({ id }) => [id, parseProvider(providers[id])])
    ) as Record<CloudProviderId, ProviderConfig>
  }
  const commit = (next: CloudConfig): Promise<void> => {
    current = next
    return file.write(next)
  }

  return {
    get: () => current,
    setProvider: (id, patch) =>
      commit({
        ...current,
        providers: { ...current.providers, [id]: { ...current.providers[id], ...patch } }
      }),
    setTotalLimit: (totalLimit) => commit({ ...current, totalLimit }),
    setCaps: (caps) => commit({ ...current, caps })
  }
}
