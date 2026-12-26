import type { ChatTurn } from '@shared/types'

export interface ListedModel {
  id: string
  label: string
  /** Set when the provider publishes prices with its models. US dollars per million tokens. */
  price?: Rates
  /** Largest reply the model accepts, in tokens. */
  maxOutput?: number
  /** Whether it can look at pictures. Missing when the provider doesn't say. */
  vision?: boolean
}

/** US dollars per million tokens. */
export interface Rates {
  input: number
  output: number
  /** Input the provider already had in its cache. */
  cached?: number
  /** Input the provider stores in its cache. */
  cacheWrite?: number
}

export interface Price extends Rates {
  /** Applies to the whole request once its input is longer than `over` tokens. */
  long?: Rates & { over: number }
  maxOutput?: number
  vision?: true
}

export interface TokenUsage {
  /** All input, including the cached parts below. */
  input: number
  cached: number
  cacheWrite: number
  /** All output, including hidden reasoning, which is billed too. */
  output: number
  /** US dollars, for providers that report what they charged. */
  cost?: number
}

export interface CloudRequest {
  key: string
  model: string
  system: string
  turns: ChatTurn[]
  /** Upper bound on output. The spending limit relies on it. */
  maxTokens: number
  signal: AbortSignal
  /** May be called several times. Each call replaces the one before. */
  onUsage: (usage: TokenUsage) => void
}

/** One cloud service. The key is passed in per call and never kept. */
export interface CloudAdapter {
  /** What a key for this service looks like, so nothing else is ever sent as one. */
  keyPattern: RegExp
  /** Shown when the clipboard holds something else. */
  keyHint: string
  /** Fails when the key is not accepted. Free of charge everywhere. */
  listModels: (key: string, signal: AbortSignal) => Promise<ListedModel[]>
  stream: (request: CloudRequest) => AsyncIterable<string>
}
