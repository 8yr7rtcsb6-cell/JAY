import type { MemoryEntry, MemoryTopic, Suggestion } from './types'

/** Nothing that opens a door belongs in a list that goes to AI models. */
const SECRET = /\b(?:password|passcode|passphrase|passwort|pin(?: code)?|api[ -]?key|secret|token|credit card|iban|recovery (?:code|phrase))\b|\bsk-|\d[\d -]{7,}\d/i
const EXPLICIT = /^(?:(?:hey|ok|okay)\s+)?(?:jay[\s,:]+)?(?:please\s+)?(?:\/remember\s+|(?:(?:can|could|will|would)\s+you\s+(?:please\s+)?)?(?:remember|note|memori[sz]e|keep in mind)(?:\s*:\s*|\s+this\s*[:,]\s*|\s+(?:for me\s+)?that\s+|\s+))(.+)$/is
/** "Remember when we…" and "remember the plan?" ask about the past. */
const ABOUT_PAST = /^(?:when|what|who|where|why|how|which|if|whether|me|us|our (?:last|talk|chat))\b/i

const IMPLICIT: [RegExp, MemoryTopic][] = [
  [/^(?:my name is|call me|i(?:’|')?m called)\s+\S/i, 'about'],
  [/^i(?:\s+(?:really|usually|generally|always|much))?\s+(?:prefer|like|love|hate|dislike|enjoy)\s+(?!(?:this|that|it|these|those|to know|how)\b)\S/i, 'preference'],
  [/^i\s+(?:do not|don(?:’|')t)\s+(?:like|want)\s+(?!(?:this|that|it|these|those|to know|you to)\b)\S/i, 'preference'],
  [/^(?:please\s+)?(?:always|never)\s+(?:answer|reply|use|give|explain|show|write|call)\b/i, 'preference'],
  [/^from now on[, ]/i, 'preference'],
  [/^my\s+(?:favou?rite|preferred|usual|default)\s.+\s(?:is|are)\s/i, 'preference'],
  [/^i(?:’|')?\s?a?m\s+(?:currently\s+)?(?:working on|building|designing|learning|studying)\s+(?!(?:this|that|it)\b)\S/i, 'work'],
  [/^i\s+(?:work|teach|study)\s+(?:as|at|in|for|with)\s/i, 'about'],
  [/^i\s+(?:use|have|own)\s+an?\s.*(?:printer|mill|laser|cutter|laptop|mac|pc|computer|camera|keyboard)\b/i, 'about']
]

/** Compares what is said, not how it is written. */
export const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const topicOf = (text: string): MemoryTopic => IMPLICIT.find(([pattern]) => pattern.test(text))?.[1] ?? 'other'
const tidy = (text: string): string => {
  const clean = text.replace(/\s+/g, ' ').replace(/[\s.!?]+$/, '').trim()
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

export type Heard = { suggestion: Suggestion; asked: boolean } | { refused: string } | null

/**
 * Finds something worth remembering in what the user wrote. This only ever suggests: nothing is kept
 * until the user says yes.
 */
export function hearMemory(message: string, known: MemoryEntry[], declined: string[] = []): Heard {
  const text = message.trim()
  if (text.length > 600 || text.includes('```')) return null
  const wanted = EXPLICIT.exec(text)?.[1]?.trim()
  if (wanted && !ABOUT_PAST.test(wanted) && (!wanted.endsWith('?') || /^(?:.*\s)?(?:can|could|will|would) you\b/i.test(text))) {
    if (SECRET.test(wanted)) return { refused: 'That looks like a password or a number to keep secret. I don’t store those, because memories go to AI models. A password manager is the right place.' }
    if (wanted.length > 500) return { refused: 'That’s too long for one memory. Tell me the part that matters most.' }
    const clean = tidy(wanted)
    return clean.length < 3 ? null : { asked: true, suggestion: { text: clean, topic: topicOf(clean), state: 'open' } }
  }
  const before = new Set([...known.map((entry) => plain(entry.text)), ...declined.map(plain)])
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (sentence.endsWith('?') || sentence.length > 200 || SECRET.test(sentence)) continue
    const found = IMPLICIT.find(([pattern]) => pattern.test(sentence.trim()))
    const clean = tidy(sentence)
    if (found && !before.has(plain(clean))) return { asked: false, suggestion: { text: clean, topic: found[1], state: 'open' } }
  }
  return null
}

/** An answer to "Shall I remember this?" Null when it is about something else. */
export function hearDecision(message: string): boolean | null {
  if (/^(?:yes|yeah|yep|sure|ok|okay|please do|do it|go ahead|remember it)(?:[ ,]+(?:please|jay|do|remember it))*[\s.!]*$/i.test(message.trim())) return true
  if (/^(?:no|nope|don(?:’|')t|do not|never mind|forget it|skip it)(?:[ ,]+(?:thanks|thank you|jay|don(?:’|')t))*[\s.!]*$/i.test(message.trim())) return false
  return null
}
