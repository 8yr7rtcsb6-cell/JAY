import type { Reading, Side } from './types'

const HOLD_MS = 1000
/** The camera may miss a hand for this long. */
const GRACE_MS = 200

/** Says yes once when an open palm was held up for a second. The hand has to do something else before it counts again. */
export function createPalmHold(): (reading: Reading, at: number) => boolean {
  const since = new Map<Side, { from: number; seen: number; done: boolean }>()
  return ({ hands }, at) => {
    let fired = false
    for (const { side, pose } of hands) {
      const known = since.get(side)
      if (pose !== 'palm') {
        if (known && at - known.seen > GRACE_MS) since.delete(side)
        continue
      }
      const held = known && at - known.seen <= GRACE_MS ? known : { from: at, seen: at, done: false }
      held.seen = at
      since.set(side, held)
      if (held.done || at - held.from < HOLD_MS) continue
      held.done = true
      fired = true
    }
    return fired
  }
}
