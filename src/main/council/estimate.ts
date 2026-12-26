import type { CouncilSeating } from '@shared/council'
import { isCloudModel } from '@shared/providers'
import type { ModelPrice } from '@shared/types'

/** Typical sizes in tokens. Output includes hidden reasoning, which services charge for too. */
const PROMPT = 500
const ANSWER = 900
const CRITIQUE = 400
const OUTPUT = 1_500

/** US dollars a council usually costs. Null when a paid model has no known price. */
export function estimateCouncil(
  { members, chair }: CouncilSeating,
  priceOf: (model: string) => ModelPrice | null
): number | null {
  const count = members.length
  const replies = [
    ...members.flatMap(({ model }) => [
      { model, input: PROMPT },
      { model, input: PROMPT + (count - 1) * ANSWER }
    ]),
    { model: chair, input: PROMPT + count * ANSWER },
    { model: chair, input: PROMPT + count * (ANSWER + CRITIQUE) + CRITIQUE }
  ]
  let total = 0
  for (const { model, input } of replies) {
    if (!isCloudModel(model)) continue
    const price = priceOf(model)
    if (!price) return null
    total += (input * price.input + OUTPUT * price.output) / 1e6
  }
  return total
}
