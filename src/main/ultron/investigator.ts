import { randomUUID } from 'node:crypto'
import type { CouncilEvent, CouncilSeating } from '@shared/council'
import { isRecord, Refusal } from '@shared/fields'
import { isCloudModel } from '@shared/providers'
import { ULTRON_LIMITS, type Problem } from '@shared/ultron'
import { readReply } from '../assistant/planner'
import type { ChatProvider, QuestionSpend } from '../assistant/providers/types'
import { checkProposal, PROPOSAL_SCHEMA, readProposal, type Checked, type Proposal } from './edits'
import { UltronError } from './error'
import { councilText, earlierText, fileText, hitsText, LOOK, LOOK_SCHEMA, problemText, WRITE, type Earlier } from './prompts'
import type { Source } from './source'

const LOCAL_TOKENS = 4096
const CLOUD_TOKENS = 12_000
const LONGEST_REPLY = 60_000
const LINES = 160
/** Lines shown in front of the one the error names. */
const ABOVE = 60

export interface Assignment {
  problem: Problem | null
  words: string
  model: string
  council: CouncilSeating | null
  earlier: Earlier | null
}
export interface Watcher {
  looking: (detail: string) => void
  looked: (file: string) => void
  /** The cause is known. The repair comes next, when there is code to change. */
  found: (cause: string, code: boolean) => void
  text: (text: string) => void
  log: (line: string) => void
}
export type Outcome = { cause: string; proposal: null } | { cause: string; proposal: Proposal; checked: Checked }

export interface Investigator {
  /** `compile` says what is wrong with a proposal that fits, or null. */
  investigate: (assignment: Assignment, compile: (checked: Checked) => Promise<string | null>, watch: Watcher, signal: AbortSignal) => Promise<Outcome>
}

interface Dependencies {
  provider: Pick<ChatProvider, 'stream'>
  source: Source
  council: { run: (id: string, question: string, seating: CouncilSeating, emit: (event: CouncilEvent) => void) => Promise<void>; cancel: (id: string) => void }
  packages: () => Promise<string[]>
}

type Look = { action: 'read'; file: string; from: number } | { action: 'search'; text: string } | { action: 'answer'; code: boolean; cause: string; file: string }

function readLook(value: unknown): Look {
  if (!isRecord(value)) throw new Refusal('The answer has to be one JSON object')
  const { action, file, from, text, code, cause } = value
  const path = typeof file === 'string' ? file.trim().replace(/^\.?\//, '').replace(/:\d+$/, '').slice(0, 200) : ''
  if (action === 'read' && path) return { action, file: path, from: typeof from === 'number' && Number.isInteger(from) && from > 0 ? from : 1 }
  if (action === 'search' && typeof text === 'string' && text.trim()) return { action, text: text.trim().slice(0, 100) }
  if (action === 'answer' && typeof cause === 'string' && cause.trim()) return { action, code: code !== false, cause: cause.trim().slice(0, 3000), file: path }
  throw new Refusal('"action" has to be "read" with "file", "search" with "text", or "answer" with "cause"')
}

/** Lets a model look at JAY's source, and turns what it proposes into checked changes. It can't do anything but look. */
export function createInvestigator({ provider, source, council, packages }: Dependencies): Investigator {
  return {
    async investigate({ problem, words, model, council: seating, earlier }, compile, watch, signal) {
      const spend: QuestionSpend = { spent: 0 }
      const isCloud = isCloudModel(model)
      let left: number = ULTRON_LIMITS.replies

      const ask = async (system: string, turns: string[], format: object): Promise<string> => {
        if (left-- <= 0) throw new UltronError(`The model used all ${ULTRON_LIMITS.replies} replies it gets, without a repair that fits. A larger model may do better.`)
        let reply = ''
        watch.text('')
        const messages = turns.map((content, index) => ({ role: index % 2 === 0 ? ('user' as const) : ('assistant' as const), content }))
        for await (const piece of provider.stream({ model, system, turns: messages, signal, spend, roomy: true, maxTokens: isCloud ? CLOUD_TOKENS : LOCAL_TOKENS, ...(isCloud ? {} : { think: false as const, format }) })) {
          reply += piece
          watch.text(reply)
          if (reply.length > LONGEST_REPLY) break
        }
        signal.throwIfAborted()
        return reply
      }

      const fault = problemText(problem, words)
      /** What the model has seen of each file. Writing the repair starts from this. */
      const seen = new Map<string, string>()
      const show = async (file: string, from: number): Promise<string> => {
        const text = fileText(file, await source.read(file), from, LINES)
        seen.set(`${file}:${from}`, text)
        watch.looked(file)
        return text
      }

      // The lines the error names come first, so that even a small model starts at the right place.
      for (const { file, line } of (problem?.frames ?? []).filter((frame, index, all) => all.findIndex((other) => other.file === frame.file) === index).slice(0, 2)) {
        await show(file, Math.max(1, line - ABOVE)).catch(() => undefined)
      }
      const start = (): string => [fault, ...seen.values(), earlier && earlierText(earlier)].filter(Boolean).join('\n\n')

      let advice = ''
      if (seating) {
        watch.looking('The council is thinking about it')
        const id = randomUUID()
        const stop = (): void => council.cancel(id)
        let trouble = ''
        signal.addEventListener('abort', stop)
        await council.run(id, councilText(fault, [...seen.values()].join('\n\n')), seating, (event) => {
          if (event.type === 'start' && event.step === 'final') advice = ''
          if (event.type === 'token' && event.step === 'final') watch.text((advice += event.text))
          if (event.type === 'end' && event.error) trouble = event.error
        }).finally(() => signal.removeEventListener('abort', stop))
        signal.throwIfAborted()
        watch.log(advice ? 'The council gave its advice' : `The council gave no answer${trouble && `: ${trouble}`}`)
      }
      const opinion = advice && `Advice from a council of models, which may be wrong:\n${advice.slice(0, 4000)}`

      // 1. Look until the cause is clear.
      const turns = [[start(), opinion].filter(Boolean).join('\n\n')]
      let answer: Extract<Look, { action: 'answer' }> | null = null
      for (let looks = 0; !answer; ) {
        const reply = await ask(LOOK, turns, LOOK_SCHEMA)
        let next: string
        try {
          const look = readLook(readReply(reply))
          if (look.action === 'answer') {
            answer = look
            break
          }
          if (looks++ >= ULTRON_LIMITS.looks) next = 'You have looked enough. Give your "answer" now.'
          else if (look.action === 'read') {
            watch.looking(`Reading ${look.file}`)
            watch.log(`Read ${look.file} from line ${look.from}`)
            next = await show(look.file, look.from)
          } else {
            watch.looking(`Searching for “${look.text}”`)
            watch.log(`Searched for “${look.text}”`)
            next = hitsText(look.text, await source.search(look.text))
          }
        } catch (error) {
          if (!(error instanceof Refusal) && !(error instanceof UltronError)) throw error
          next = `${error.message}. Answer with one JSON object as described.`
        }
        turns.push(reply.slice(0, 2000) || '-', next)
      }
      watch.found(answer.cause, answer.code)
      if (!answer.code) return { cause: answer.cause, proposal: null }
      if (answer.file && ![...seen.keys()].some((key) => key.startsWith(`${answer.file}:`))) await show(answer.file, 1).catch(() => undefined)

      // 2. Write the repair, until it fits and compiles.
      const known = await packages()
      const question = [fault, `Cause: ${answer.cause}`, ...seen.values(), opinion, earlier && earlierText(earlier)].filter(Boolean).join('\n\n')
      const tries = [question]
      let last = ''
      for (let attempt = 0; attempt <= ULTRON_LIMITS.corrections; attempt++) {
        const reply = await ask(WRITE, tries, PROPOSAL_SCHEMA)
        try {
          const proposal = readProposal(readReply(reply))
          const checked = await checkProposal(proposal, source.read, known)
          const wrong = await compile(checked)
          if (!wrong) return { cause: answer.cause, proposal, checked }
          last = 'It doesn’t compile.'
          watch.log(`Try ${attempt + 1} doesn’t compile`)
          tries.push(reply, `This repair doesn’t compile:\n${wrong}\n\nAnswer with the complete corrected JSON object.`)
        } catch (error) {
          if (!(error instanceof Refusal)) throw error
          last = `${error.message}.`
          watch.log(`Try ${attempt + 1} was refused: ${error.message}`)
          tries.push(reply.slice(0, 20_000) || '-', `${error.message}.\n\nAnswer with the complete corrected JSON object.`)
        }
      }
      throw new UltronError(`The model couldn’t write a repair that fits. ${last}`)
    }
  }
}
