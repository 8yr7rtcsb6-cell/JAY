/** The specialists a council can have, in the order they are lettered. */
export const COUNCIL_ROLES = [
  { id: 'research', name: 'Research', focus: 'Facts, evidence and what is still uncertain' },
  { id: 'coding', name: 'Coding', focus: 'Working code, edge cases and tests' },
  { id: 'engineering', name: 'Engineering', focus: 'Trade-offs, limits and what fails in practice' },
  { id: 'creativity', name: 'Creativity', focus: 'Fresh angles and options others miss' },
  { id: 'reasoning', name: 'Reasoning', focus: 'Logic, assumptions and hidden mistakes' }
] as const

export type CouncilRole = (typeof COUNCIL_ROLES)[number]['id']

export const findRole = (id: unknown): (typeof COUNCIL_ROLES)[number] | undefined =>
  COUNCIL_ROLES.find((role) => role.id === id)

/** With fewer there is nothing to compare. */
export const MIN_MEMBERS = 2
export const MAX_QUESTION_LENGTH = 12_000
export const MAX_CONTEXT_LENGTH = 6_000

export interface CouncilMember {
  role: CouncilRole
  model: string
}

export interface CouncilSeating {
  members: CouncilMember[]
  /** The model that compares the answers and writes the final one. */
  chair: string
}

/** Every member answers and critiques once, the chair compares and combines. There are no further rounds. */
export const repliesIn = (members: number): number => members * 2 + 2

export type CouncilStepId = `answer:${CouncilRole}` | `review:${CouncilRole}` | 'comparison' | 'final'

export interface CouncilStep {
  status: 'running' | 'done' | 'failed' | 'stopped'
  content: string
  error?: string
  /** The local model that stepped in when the chosen one reached a limit. */
  standIn?: string
}

/** One question with everything the council said about it. */
export interface CouncilSession extends CouncilSeating {
  id: string
  question: string
  /** The conversation before the question, when it was asked in the chat. */
  context?: string
  createdAt: number
  /** Only holds the steps that have started. */
  steps: Partial<Record<CouncilStepId, CouncilStep>>
  /** Why the council ended early. */
  error?: string
}

export type CouncilRequest = Pick<CouncilSession, 'id' | 'question' | 'members' | 'chair' | 'context'>

export type CouncilEvent = { councilId: string } & (
  | { type: 'start'; step: CouncilStepId; standIn?: string }
  | { type: 'token'; step: CouncilStepId; text: string }
  | { type: 'finish'; step: CouncilStepId; status: 'done' | 'stopped' }
  | { type: 'finish'; step: CouncilStepId; status: 'failed'; error: string }
  /** Always the last event. */
  | { type: 'end'; error?: string }
)

/** Who sits where. A missing role uses the default, an empty string leaves the seat empty. */
export interface CouncilSetup {
  seats: Partial<Record<CouncilRole, string>>
  chair: string
}

/** Members judge each other by letter, so a well-known name can't sway them. */
export const letterOf = (index: number): string => String.fromCharCode(65 + index)

export const answerOf = (session: CouncilSession, role: CouncilRole): CouncilStep | undefined =>
  session.steps[`answer:${role}`]
export const reviewOf = (session: CouncilSession, role: CouncilRole): CouncilStep | undefined =>
  session.steps[`review:${role}`]

export const finishedAnswers = (session: CouncilSession): CouncilMember[] =>
  session.members.filter(({ role }) => answerOf(session, role)?.status === 'done')

export function applyCouncilEvent(session: CouncilSession, event: CouncilEvent): CouncilSession {
  if (event.type === 'end') {
    const { error: _, ...rest } = session
    return event.error ? { ...rest, error: event.error } : rest
  }
  const { step } = event
  const before = session.steps[step] ?? { status: 'running', content: '' }
  const after = (): CouncilStep => {
    switch (event.type) {
      case 'start':
        return { status: 'running', content: '', ...(event.standIn ? { standIn: event.standIn } : {}) }
      case 'token':
        return { ...before, content: before.content + event.text }
      case 'finish':
        return event.status === 'failed'
          ? { ...before, status: 'failed', error: event.error }
          : { ...before, status: event.status }
    }
  }
  return { ...session, steps: { ...session.steps, [step]: after() } }
}

/** `SCORE B: 7`, also with the bold, bullets and `/10` that models like to add. */
const SCORE_LINE = /^[ \t>*_#`-]*SCORE[ \t]+(?:ANSWER[ \t]+)?([A-E])\b[ \t*_`]*[:=-][ \t*_`]*(\d+(?:\.\d+)?)(?:[ \t]*\/[ \t]*10)?[ \t*_`.]*$/gim

/** Splits a critique into its text and the scores at the end. */
export function parseReview(content: string): { text: string; scores: Record<string, number> } {
  const scores: Record<string, number> = {}
  for (const [, letter = '', value] of content.matchAll(SCORE_LINE)) {
    const score = Number(value)
    if (score <= 10) scores[letter.toUpperCase()] = score
  }
  return { text: content.replace(SCORE_LINE, '').trim(), scores }
}

/** Average score a member got from the others. Null when nobody gave one. */
export function standingOf(session: CouncilSession, index: number): { score: number; votes: number } | null {
  const letter = letterOf(index)
  const votes = session.members.flatMap(({ role }, reviewer) => {
    const review = reviewOf(session, role)
    if (reviewer === index || review?.status !== 'done') return []
    return parseReview(review.content).scores[letter] ?? []
  })
  if (votes.length === 0) return null
  return { score: votes.reduce((sum, vote) => sum + vote, 0) / votes.length, votes: votes.length }
}
