import type { AssistantErrorCode, ChatTurn, ProviderStatus } from '@shared/types'

/** Adds up what one question costs, across every model that works on it. */
export interface QuestionSpend {
  /** US dollars */
  spent: number
}

export interface ChatRequest {
  model: string
  system: string
  turns: ChatTurn[]
  signal: AbortSignal
  /** Longest reply, including hidden reasoning. Without it the backend decides. */
  maxTokens?: number
  /** False asks a local model to answer straight away, without hidden reasoning first. */
  think?: false
  /** JSON schema of the reply. Local models are held to it. Others only know it from the prompt. */
  format?: object
  /** Makes room for the whole prompt. A local model would cut off the start of a long one. */
  roomy?: true
  /** Share one between requests that belong to the same question. */
  spend?: QuestionSpend
}

export interface PullProgress {
  completed: number
  total: number
}

/** An AI backend. Implement this to add another one. */
export interface ChatProvider {
  status: () => Promise<ProviderStatus>
  /** Yields reply text as it is generated. Throws ProviderError on failure. */
  stream: (request: ChatRequest) => AsyncIterable<string>
  /** Downloads a model and yields the bytes done so far. */
  pull: (model: string, signal: AbortSignal) => AsyncIterable<PullProgress>
}

export class ProviderError extends Error {
  constructor(
    readonly code: AssistantErrorCode,
    message: string
  ) {
    super(message)
  }
}
