import type { Extracted } from './extract'

const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const COMMON = new Set('the and for that this with from what which does document file pdf page about have has are was were can could would should you your tell give me say says summary summarise summarize read explain analyse analyze please who when where how why into any all its their there them than then'.split(' '))

/** "3, 5 to 7 and 9" */
export function spans(numbers: number[]): string {
  const parts: string[] = []
  for (let index = 0; index < numbers.length; index++) {
    const first = numbers[index] ?? 0
    let last = first
    while (numbers[index + 1] === last + 1) last = numbers[++index] ?? last
    parts.push(first === last ? `${first}` : last === first + 1 ? `${first}, ${last}` : `${first} to ${last}`)
  }
  return parts.length > 8 ? `${parts.slice(0, 8).join(', ')} and others` : parts.join(', ')
}

export interface Passages {
  text: string
  /** Says so when a model gets only some of the pages. Null when it got everything. */
  note: string | null
}

/**
 * What fits of a document: everything, or else the pages that share words with the question. For a
 * summary, pages from beginning to end.
 */
export function choosePassages({ unit, pages }: Extracted, question: string, room: number): Passages {
  const show = (index: number, text: string): string => `[${unit} ${index + 1}]\n${text}`
  const filled = pages.map((text, index) => ({ text, index })).filter(({ text }) => text.trim())
  const all = filled.map(({ text, index }) => show(index, text)).join('\n\n')
  if (all.length <= room) return { text: all, note: null }

  const terms = [...new Set(plain(question).split(/[^\p{L}\p{N}]+/u))].filter((word) => word.length > 2 && !COMMON.has(word))
  const pages_ = filled.map((page) => ({ ...page, plain: plain(page.text) }))
  const weights = terms.map((term) => {
    const count = pages_.filter((page) => page.plain.includes(term)).length
    // A word that is on every page says nothing about which one is meant.
    return count === 0 ? 0 : Math.log(1 + pages_.length / count)
  })
  const named = new Set([...question.matchAll(/\b(?:pages?|slides?|sheets?|parts?) (\d{1,4})(?:\s*(?:-|to|–)\s*(\d{1,4}))?/gi)].flatMap(([, from, to]) => {
    const start = Number(from)
    return Array.from({ length: Math.min(200, Math.max(1, Number(to ?? from) - start + 1)) }, (_, step) => start + step - 1)
  }))
  const scored = pages_.map((page) => ({ ...page, score: (named.has(page.index) ? 1000 : 0) + terms.reduce((sum, term, at) => sum + (page.plain.includes(term) ? (weights[at] ?? 0) : 0), 0) }))
  const isAbout = scored.some(({ score }) => score > 0)
  const average = all.length / filled.length
  const many = Math.max(2, Math.floor(room / average))
  // Without a clue, evenly spread, with the beginning and the end.
  const even = new Set(Array.from({ length: many }, (_, step) => Math.round((step * (scored.length - 1)) / (many - 1))))
  const order = isAbout ? scored.toSorted((a, b) => b.score - a.score || a.index - b.index) : [...scored.filter((_, at) => even.has(at)), ...scored.filter((_, at) => !even.has(at))]
  const taken: { index: number; text: string }[] = []
  let left = room
  for (const { index, text, score } of order) {
    if (isAbout && score === 0) break
    const shown = show(index, text)
    if (shown.length + 2 > left) {
      if (left > 600 && taken.length === 0) taken.push({ index, text: `${shown.slice(0, left - 20)} […]` })
      continue
    }
    taken.push({ index, text: shown })
    left -= shown.length + 2
  }
  taken.sort((a, b) => a.index - b.index)
  const word = pages.length === 1 ? unit : `${unit}s`
  return { text: taken.map(({ text }) => text).join('\n\n'), note: `Read ${taken.length} of ${pages.length} ${word}: ${spans(taken.map(({ index }) => index + 1))}` }
}
