import { estimateTokens } from '../assistant/tokens'

const CUT_NOTE = '\n[The rest was left out to save space.]'

function clip(text: string, limit: number): string {
  const size = estimateTokens(text)
  if (size <= limit) return text
  return text.slice(0, Math.floor((text.length * limit) / size)) + CUT_NOTE
}

/**
 * Makes several texts fit in one prompt. Short ones stay whole and the longest are
 * cut, because a model that gets too much silently loses the start of its prompt.
 */
export function fitTexts(texts: string[], budget: number): string[] {
  let left = budget
  let limit = Infinity
  const sizes = texts.map(estimateTokens).sort((a, b) => a - b)
  for (const [index, size] of sizes.entries()) {
    const share = left / (sizes.length - index)
    if (size > share) {
      limit = share
      break
    }
    left -= size
  }
  return texts.map((text) => clip(text, limit))
}
