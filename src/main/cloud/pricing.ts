import type { CloudProviderId } from '@shared/providers'
import type { ModelPrice } from '@shared/types'
import table from './prices.json'
import type { ListedModel, Price, Rates, TokenUsage } from './types'

/** Longest reply JAY asks a paid model for. */
export const MAX_REPLY_TOKENS = 16_000
/** With less room than this there is no point in starting. */
const MIN_REPLY_TOKENS = 1_000

export const PRICES_DATE = table.updated

const bundled = table.models as Partial<Record<CloudProviderId, Record<string, Price>>>

/** Finds the bundled price, also when only the date or `-latest` at the end differs. */
export function bundledPrice(provider: CloudProviderId, model: string): Price | null {
  const prices = bundled[provider] ?? {}
  const base = model.replace(/-(latest|\d{4}-\d{2}-\d{2}|\d{8})$/, '')
  return prices[model] ?? prices[base] ?? prices[`${base}-latest`] ?? null
}

/** The user's own price wins, then what the provider publishes, then the bundled list. */
export function resolvePrice(
  provider: CloudProviderId,
  model: ListedModel,
  own: ModelPrice | undefined
): Price | null {
  return own ?? model.price ?? bundledPrice(provider, model.id)
}

/** Unknown counts as no, because sending a picture for nothing would still cost money and privacy. */
export const canSee = (provider: CloudProviderId, model: ListedModel): boolean =>
  model.vision ?? bundledPrice(provider, model.id)?.vision ?? false

/**
 * The most one picture can count for, in tokens. Services count pictures in different ways, so
 * this is a high guess that keeps the limits safe. What JAY books is what the service reports.
 * OpenAI's small models have been seen to count over 60,000 for a single one.
 */
export const pictureTokens = (model: string): number => (/\b(gpt|o\d).*-(mini|nano)\b/.test(model) ? 70_000 : 6_000)

const ratesFor = (price: Price, input: number): Rates =>
  price.long && input > price.long.over ? price.long : price

export function costOf(price: Price, usage: TokenUsage): number {
  const rates = ratesFor(price, usage.input)
  const fresh = Math.max(0, usage.input - usage.cached - usage.cacheWrite)
  return (
    (fresh * rates.input +
      usage.cached * (rates.cached ?? rates.input) +
      usage.cacheWrite * (rates.cacheWrite ?? rates.input) +
      usage.output * rates.output) /
    1e6
  )
}

export interface ReplyPlan {
  maxTokens: number
  /** The most this reply can cost, in US dollars. */
  reserve: number
}

/**
 * Makes a reply fit in what is left of the budget by capping its length.
 * Null when there isn't enough left for a useful one.
 */
export function planReply(price: Price, input: number, cap: number, remaining: number): ReplyPlan | null {
  const rates = ratesFor(price, input)
  const inputCost = (input * Math.max(rates.input, rates.cacheWrite ?? 0)) / 1e6
  const perToken = rates.output / 1e6
  // A free model fits any limit, also one of zero or one that is used up.
  if (inputCost === 0 && perToken === 0) return { maxTokens: cap, reserve: 0 }
  const affordable = perToken > 0 ? Math.floor((remaining - inputCost) / perToken) : cap
  if (remaining <= 0 || inputCost > remaining || affordable < Math.min(MIN_REPLY_TOKENS, cap)) return null
  const maxTokens = Math.min(cap, affordable)
  return { maxTokens, reserve: inputCost + maxTokens * perToken }
}
