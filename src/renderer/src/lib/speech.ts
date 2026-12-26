import { MAX_SPOKEN_LENGTH } from '@shared/voice'

/** Turns Markdown into words worth hearing. */
export function toSpokenText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link on screen')
    .replace(/^\s*(?:#{1,6}|[-*+]|>|\d+[.)])\s+/, '')
    .replace(/[*_`#>|~]+/g, ' ')
    .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+(?=[.,!?;:])/g, '')
    .trim()
}

/** Where a full stop doesn't end the sentence: after a list number or a short form. */
const NOT_AN_END = /(?:^|\s)(?:\d+|Dr|Mr|Mrs|Ms|Prof|St|vs|etc|e\.g|i\.e|approx|No)\.$/i
const SENTENCE_END = /[.!?…]+["”’)\]*_]*(?=\s)|\n/g

/** Splits a very long sentence at commas, so JAY can start speaking sooner. */
function inBreaths(sentence: string): string[] {
  if (sentence.length <= 240) return [sentence]
  const parts: string[] = []
  for (const piece of sentence.split(/(?<=[,;:–—])\s+/)) {
    const last = parts.at(-1)
    if (last !== undefined && last.length + piece.length < 200) parts[parts.length - 1] = `${last} ${piece}`
    else parts.push(piece.slice(0, MAX_SPOKEN_LENGTH))
  }
  return parts
}

/**
 * Reads the part of a growing reply that is ready to be spoken: whole
 * sentences, with code and tables only mentioned. Continue at `next`.
 */
export function readAhead(
  reply: string,
  from: number,
  finished: boolean
): { sentences: string[]; next: number } {
  const sentences: string[] = []
  let position = from

  const say = (end: number): void => {
    const spoken = toSpokenText(reply.slice(position, end))
    if (/[\p{L}\p{N}]/u.test(spoken)) sentences.push(...inBreaths(spoken))
    position = end
  }

  while (position < reply.length) {
    const rest = reply.slice(position)
    const block = /^\s*(?:(```|~~~)|\|)/.exec(rest)
    if (block && (position === 0 || /\n\s*$/.test(reply.slice(0, position)) || /^\s*\n/.test(rest))) {
      const fence = block[1]
      const end = fence
        ? new RegExp(`${fence}[\\s\\S]*?\\n\\s*${fence}[^\\n]*(?:\\n|$)`).exec(rest)
        : /^\s*(?:\|[^\n]*\n)+(?!\|)(?=[\s\S])/.exec(rest)
      if (!end && !finished) break
      sentences.push(fence ? 'The code is on screen.' : 'The table is on screen.')
      position = end ? position + end.index + end[0].length : reply.length
      continue
    }
    SENTENCE_END.lastIndex = 0
    let match: RegExpExecArray | null
    do match = SENTENCE_END.exec(rest)
    while (match && NOT_AN_END.test(rest.slice(0, match.index + 1)))
    if (match) say(position + match.index + match[0].length)
    else if (finished) say(reply.length)
    else break
  }
  return { sentences, next: position }
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []

/** Whether the microphone probably picked up JAY's own voice from the loudspeakers. */
export function isEcho(heard: string, spoken: string): boolean {
  const said = new Set(words(spoken))
  const caught = words(heard)
  if (caught.length < 2 || said.size === 0) return false
  return caught.filter((word) => said.has(word)).length / caught.length >= 0.75
}

const STOP =
  /^(?:please )?(?:stop|stop (?:it|talking|speaking)|be quiet|quiet|silence|shut up|enough|that's enough|pause|cancel|never ?mind)(?: please| jay| now| thanks)*$/
const GOODBYE =
  /^(?:(?:ok|okay|no|thanks|thank you|great)[ ,]*)*(?:goodbye|bye|bye bye|that's all|that is all|that'll be all|stop listening|go to sleep|thank you|thanks|no thanks)(?: jay| for now)*$/

/** Short phrases that steer the conversation instead of being sent. */
export function spokenOrder(text: string): 'stop' | 'goodbye' | null {
  const plain = words(text).join(' ')
  if (STOP.test(plain)) return 'stop'
  return GOODBYE.test(plain) ? 'goodbye' : null
}
