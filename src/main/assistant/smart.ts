import { isCloudModel, parseCloudModel } from '@shared/providers'
import type { ChatTurn, LimitFallback, ModelPrice } from '@shared/types'

export type Task = 'coding' | 'reasoning' | 'writing' | 'everyday'
/** How strong a model the question needs, and how strong a model probably is. */
export type Level = 1 | 2 | 3

export interface Need {
  task: Task
  level: Level
}

export interface Candidate {
  id: string
  /** Null for a local model, and for a paid one without a known price. */
  price: ModelPrice | null
}

const LONG_MESSAGE = 1_200
const MEDIUM_MESSAGE = 300
const FOLLOW_UP = 80

const CODING =
  /```|\b(code|coding|debug|bug|function|regex|sql|api|typescript|javascript|python|java|rust|golang|react|css|html|script|compile|compiler|stack ?trace|exception|unit tests?|refactor|algorithm|git|docker)\b|c\+\+|c#/i
const REASONING =
  /\b(prove|proof|derive|calculate|solve|equation|trade-?offs?|analy[sz]e|evaluate|strategy|step by step|root cause|optimi[sz]e|design an?|architecture|diagnose|pros and cons)\b/i
const WRITING =
  /\b(write|draft|rewrite|proofread|summari[sz]e|translate)\b.*\b(essay|story|email|letter|article|report|post|poem|speech|text|summary|chapter)\b/is
const HARD = /\b(architecture|prove|proof|refactor|concurren\w*|race condition|security|optimi[sz]e|in depth|thorough\w*|complex)\b/i

function needOf(text: string): Need {
  const long = text.length > LONG_MESSAGE
  const task: Task = CODING.test(text)
    ? 'coding'
    : REASONING.test(text)
      ? 'reasoning'
      : WRITING.test(text)
        ? 'writing'
        : 'everyday'
  if (task === 'everyday') return { task, level: long ? 3 : text.length > MEDIUM_MESSAGE ? 2 : 1 }
  return { task, level: long || HARD.test(text) ? 3 : 2 }
}

/**
 * Reads the kind of question from its words and length. This runs here and asks no model,
 * so it is free, instant and private. It only has to be right most of the time.
 */
export function readNeed(turns: ChatTurn[]): Need {
  const [last, before] = turns.filter(({ role }) => role === 'user').toReversed()
  const need = needOf(last?.content ?? '')
  if (!before || !last || last.content.length > FOLLOW_UP || need.task !== 'everyday') return need
  // "And now with tests?" belongs to the question before it.
  return needOf(before.content)
}

/** Price is the only sign of strength every service publishes. For local models it is the size. */
function levelOf({ id, price }: Candidate): Level {
  if (isCloudModel(id)) return price && price.output >= 5 ? 3 : 2
  const size = Number(/(\d+(?:\.\d+)?)b\b/i.exec(id)?.[1] ?? 0)
  return size >= 60 ? 3 : size >= 12 ? 2 : 1
}

const costOf = ({ id, price }: Candidate): number =>
  isCloudModel(id) ? (price ? price.input + price.output : Infinity) : 0

const isCoder = ({ id }: Candidate): boolean => /code|coder|codex|devstral/i.test(id)

/**
 * Best first: the cheapest model that is strong enough. When none is, the strongest.
 * Candidates come in the user's order of preference, which decides a tie.
 */
export function rank({ task, level }: Need, candidates: Candidate[]): string[] {
  const shortfall = (candidate: Candidate): number => Math.max(0, level - levelOf(candidate))
  const difference = (a: number, b: number): number => (a === b ? 0 : a - b)
  return candidates
    .toSorted(
      (a, b) =>
        shortfall(a) - shortfall(b) ||
        difference(costOf(a), costOf(b)) ||
        (task === 'coding' ? Number(isCoder(b)) - Number(isCoder(a)) : 0)
    )
    .map(({ id }) => id)
}

/**
 * What to try, in order. Every entry is tried once at most, so this always ends.
 * One model per service, because a used-up account refuses its other models too.
 */
export function attemptsFrom(first: string, ranked: string[], fallback: LimitFallback): string[] {
  if (fallback === 'none' || !isCloudModel(first)) return [first]
  const used = new Set([parseCloudModel(first)?.provider.id])
  const others = ranked.filter((id) => {
    const service = parseCloudModel(id)?.provider.id
    if (!service || used.has(service)) return false
    used.add(service)
    return true
  })
  const local = ranked.filter((id) => !isCloudModel(id)).slice(0, 1)
  return [first, ...(fallback === 'authorised' ? others : []), ...local]
}
