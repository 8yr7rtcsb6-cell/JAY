import {
  answerOf,
  MIN_MEMBERS,
  repliesIn,
  reviewOf,
  type CouncilEvent,
  type CouncilRequest,
  type CouncilSeating,
  type CouncilSession,
  type CouncilStepId
} from '@shared/council'
import { isCloudModel, modelLabel } from '@shared/providers'
import type { LimitFallback, MemoryEntry, ModelPrice } from '@shared/types'
import { ProviderError, type ChatProvider } from '../assistant/providers/types'
import { estimateCouncil } from './estimate'
import {
  answerPrompt,
  comparisonPrompt,
  finalPrompt,
  reviewPrompt,
  toContribution,
  type Contribution,
  type Prompt
} from './prompts'

/** Longest reply per step, including hidden reasoning. */
const LOCAL_REPLY_TOKENS = 4_096
const CLOUD_REPLY_TOKENS = 8_000

type Emit = (event: CouncilEvent) => void

export interface Council {
  /** Answers, comparison, critiques and the final answer. Ends in exactly one `end` event. */
  run: (request: CouncilRequest, emit: Emit) => Promise<void>
  /** Writes only the final answer again, from what the council already said. */
  combine: (session: CouncilSession, emit: Emit) => Promise<void>
  cancel: (councilId: string) => void
  cancelAll: () => void
  /** US dollars it usually costs. Null when a price is unknown. */
  estimate: (seating: CouncilSeating) => number | null
}

interface Dependencies {
  provider: Pick<ChatProvider, 'status' | 'stream'>
  memories: (question: string) => MemoryEntry[]
  shareMemories: () => boolean
  fallback: () => LimitFallback
  priceOf: (model: string) => ModelPrice | null
  now: () => Date
}

/** Asks one model for one step. Resolves to null when it failed or was stopped. */
type Ask = (step: CouncilStepId, model: string, prompt: Prompt) => Promise<string | null>

/** The answer failed on a limit before it started, so another model may try. */
const LIMIT_REACHED = Symbol('limit reached')

/** The chat before the question, so "make it shorter" makes sense to the council. */
const questionOf = ({ question, context }: CouncilRequest): string =>
  context ? `Earlier in this conversation:\n${context}\n\nThe question to answer now:\n${question}` : question

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong.'

export function createCouncil({
  provider,
  memories,
  shareMemories,
  fallback,
  priceOf,
  now
}: Dependencies): Council {
  const running = new Map<string, AbortController>()

  /**
   * Models on this computer take turns. Together they would fight over memory, and
   * the last in line could wait so long that its connection times out.
   */
  let localQueue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = localQueue.then(work)
    localQueue = result.catch(() => undefined)
    return result
  }

  const createAsk = (
    councilId: string,
    signal: AbortSignal,
    emit: Emit,
    standIn: string | null,
    seats: number
  ): Ask => {
    const spend = { spent: 0 }
    /** Models that reached a limit. Asking them again would only waste a request. */
    const limited = new Set<string>()
    /**
     * The steps are fixed, so a council always ends. This holds even if someone adds a
     * round by mistake: every reply, and one stand-in for it, and then nothing more.
     */
    let requestsLeft = repliesIn(seats) * 2

    const work = async (
      step: CouncilStepId,
      model: string,
      prompt: Prompt,
      substitute: boolean
    ): Promise<string | null | typeof LIMIT_REACHED> => {
      if (signal.aborted) return null
      emit({ councilId, type: 'start', step, ...(substitute ? { standIn: model } : {}) })
      let text = ''
      try {
        if (requestsLeft-- <= 0) throw new Error('The council reached its maximum number of replies.')
        const reply = provider.stream({
          model,
          system: prompt.system,
          turns: [{ role: 'user', content: prompt.content }],
          signal,
          maxTokens: isCloudModel(model) ? CLOUD_REPLY_TOKENS : LOCAL_REPLY_TOKENS,
          // Thinking can take a laptop minutes per step, and the critiques already double-check.
          think: false,
          spend
        })
        for await (const part of reply) {
          text += part
          emit({ councilId, type: 'token', step, text: part })
        }
        // Some streams end quietly when they are stopped.
        signal.throwIfAborted()
        if (!text.trim()) throw new Error(`${modelLabel(model)} finished without writing anything.`)
        emit({ councilId, type: 'finish', step, status: 'done' })
        return text
      } catch (error) {
        const isLimit = error instanceof ProviderError && error.code === 'limit'
        if (isLimit && !text && !signal.aborted && standIn && !substitute) return LIMIT_REACHED
        if (signal.aborted) emit({ councilId, type: 'finish', step, status: 'stopped' })
        else emit({ councilId, type: 'finish', step, status: 'failed', error: messageOf(error) })
        return null
      }
    }
    return async (step, model, prompt) => {
      if (!isCloudModel(model)) {
        const result = await inTurn(() => work(step, model, prompt, false))
        return typeof result === 'string' ? result : null
      }
      if (!limited.has(model) || !standIn) {
        const result = await work(step, model, prompt, false)
        if (result !== LIMIT_REACHED) return result
        limited.add(model)
      }
      // Only ever a model on this computer: the others may be services the user didn't seat.
      const result = await inTurn(() => work(step, standIn ?? model, prompt, true))
      return typeof result === 'string' ? result : null
    }
  }

  /**
   * Nobody is replaced here: a model that is gone could otherwise turn into a paid one.
   * Resolves to the local model that may stand in when a paid one reaches a limit.
   */
  async function checkModels(models: string[]): Promise<string | null> {
    const { online, models: local, cloud, activeModel } = await provider.status()
    for (const model of models) {
      if (local.includes(model) || cloud.includes(model)) continue
      throw new Error(
        !online && !isCloudModel(model)
          ? 'Ollama isn’t running. Start it, then ask again.'
          : isCloudModel(model)
            ? `${modelLabel(model)} can’t be used right now. Leave Eco Mode, or check it in Connections.`
            : `${modelLabel(model)} is no longer available. Pick another model for its seat.`
      )
    }
    if (fallback() === 'none') return null
    return activeModel && local.includes(activeModel) ? activeModel : (local[0] ?? null)
  }

  /**
   * Answers are passed on to the other members, so a memory given to a local one could
   * still leave this computer. They are only used when everyone is local or may see them.
   */
  const memoriesFor = ({ members, chair, question }: CouncilRequest): MemoryEntry[] => {
    const allLocal = ![chair, ...members.map(({ model }) => model)].some(isCloudModel)
    return allLocal || shareMemories() ? memories(question) : []
  }

  const start = async (
    councilId: string,
    { members, chair }: CouncilSeating,
    emit: Emit,
    work: (ask: Ask, signal: AbortSignal) => Promise<void>
  ): Promise<void> => {
    if (running.size > 0) {
      return emit({ councilId, type: 'end', error: 'The council is still busy with another question.' })
    }
    const controller = new AbortController()
    running.set(councilId, controller)
    let error: string | undefined
    try {
      const standIn = await checkModels([chair, ...members.map(({ model }) => model)])
      await work(createAsk(councilId, controller.signal, emit, standIn, members.length), controller.signal)
    } catch (reason) {
      if (!controller.signal.aborted) error = messageOf(reason)
    } finally {
      running.delete(councilId)
    }
    emit({ councilId, type: 'end', ...(error ? { error } : {}) })
  }

  const isGiven = (entry: Contribution | null): entry is Contribution => entry !== null

  return {
    run: (request, emit) =>
      start(request.id, request, emit, async (ask, signal) => {
        const { members, chair } = request
        const question = questionOf(request)
        const known = memoriesFor(request)

        /** Runs a step for some members. The same local model goes back to back, so it loads once. */
        const collect = async (
          who: { role: Contribution['role']; model: string; index: number }[],
          kind: 'answer' | 'review',
          prompt: (role: Contribution['role']) => Prompt
        ): Promise<Contribution[]> => {
          const replies = await Promise.all(
            who
              .toSorted((a, b) => a.model.localeCompare(b.model))
              .map(async ({ role, model, index }) => {
                const text = await ask(`${kind}:${role}`, model, prompt(role))
                return text === null ? null : toContribution({ role, model }, index, text)
              })
          )
          return replies.filter(isGiven).sort((a, b) => a.letter.localeCompare(b.letter))
        }

        const seated = members.map((member, index) => ({ ...member, index }))
        const answers = await collect(seated, 'answer', (role) =>
          answerPrompt(role, question, known, now())
        )
        signal.throwIfAborted()
        if (answers.length < MIN_MEMBERS) {
          throw new Error(
            answers.length === 1
              ? 'Only one member answered, so there was nothing to compare.'
              : 'None of the members could answer.'
          )
        }

        const present = seated.filter(({ role }) => answers.some((answer) => answer.role === role))
        const [reviews, comparison] = await Promise.all([
          collect(present, 'review', (role) =>
            reviewPrompt(role, question, answers.filter((answer) => answer.role !== role))
          ),
          ask('comparison', chair, comparisonPrompt(question, answers))
        ])
        signal.throwIfAborted()
        await ask(
          'final',
          chair,
          finalPrompt({ question, answers, reviews, comparison, memories: known, now: now() })
        )
      }),

    combine: (session, emit) =>
      // Only the chair works now, so a member's model may be gone.
      start(session.id, { members: [], chair: session.chair }, emit, async (ask) => {
        const { members, chair, steps } = session
        const question = questionOf(session)
        const pick = (stepOf: typeof answerOf): Contribution[] =>
          members
            .map((member, index) => {
              const step = stepOf(session, member.role)
              return step?.status === 'done' ? toContribution(member, index, step.content) : null
            })
            .filter(isGiven)
        const answers = pick(answerOf)
        if (answers.length < MIN_MEMBERS) throw new Error('There aren’t enough answers to combine.')
        await ask(
          'final',
          chair,
          finalPrompt({
            question,
            answers,
            reviews: pick(reviewOf),
            comparison: steps.comparison?.status === 'done' ? steps.comparison.content : null,
            memories: memoriesFor(session),
            now: now()
          })
        )
      }),

    cancel: (councilId) => running.get(councilId)?.abort(),
    cancelAll: () => running.forEach((controller) => controller.abort()),
    estimate: (seating) => estimateCouncil(seating, priceOf)
  }
}
