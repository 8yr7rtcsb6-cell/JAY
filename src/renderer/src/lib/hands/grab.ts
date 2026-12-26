import type { HandCursor, Spot } from './cursor'
import { wrap } from './shape'
import type { Side } from './types'

/**
 * Opening the fingers drags the hand along, so an object stays put once the pinch opens this much
 * within this time. Slower changes come from turning the wrist, which hides part of the pinch.
 */
const OPENING = 0.12
const OPENING_MS = 200
/** Below this the object is let go. */
const LOOSE = 0.5
/** Metres. Hands that touch have no distance to compare with. */
const CLOSEST = 0.05
/** From here on a closing hand shows what it would grab. */
const CLOSING = 0.35
/** The camera may lose a hand for this long without dropping the object. */
const GRACE_MS = 400
/** An object that was highlighted just now is still meant when the fingers close beside it. */
const AIM_MS = 300
/** Nobody holds a wrist perfectly still, so the first degrees don't count. */
const STILL_DEGREES = 10
/** A wrist turns about 60° comfortably. This makes that a quarter turn. */
const TURN_GAIN = 1.8

/** What the hands did to the object since it was grabbed. */
export interface Grab {
  id: string
  doing: 'move' | 'resize'
  /** Pixels on the stage. */
  shift: Spot
  /** Degrees, clockwise as seen along the arm. */
  turn: number
  factor: number
}

export interface Grip {
  /** What the hands point at. */
  hover: string | null
  grab: Grab | null
  /** Hands that hold the object. */
  holding: Side[]
}

export interface Aim {
  /** The object at a place on the stage. */
  pick: (spot: Spot) => string | null
  /** The one selected object, which two hands may resize without touching it. */
  selected: string | null
}

interface Holder {
  seen: number
  /** How closed the pinch was lately. */
  pinches: { at: number; pinch: number }[]
  /** The latest cursor while the fingers weren't opening. */
  now: HandCursor
  start: HandCursor
}

const between = (a: Spot, b: Spot): Spot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const apart = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.y - b.y)

function wristTurn(from: number, to: number): number {
  const change = wrap(to - from)
  return Math.sign(change) * Math.max(0, Math.abs(change) - STILL_DEGREES) * TURN_GAIN
}

/** Distance between the hands in real terms, so coming closer to the camera isn't spreading. */
function spread(a: HandCursor, b: HandCursor): number {
  return apart(a.tip, b.tip) / Math.max((a.closeness + b.closeness) / 2, 1)
}

/**
 * Decides what is grabbed and how far it was moved, turned and resized. It knows nothing about 3D.
 * One hand moves and turns, two hands resize. Changing between them continues where it was.
 */
export function createGrabber(): {
  step: (cursors: HandCursor[], at: number, aim: Aim) => Grip
  drop: () => void
} {
  const holders = new Map<Side, Holder>()
  /** Hands that are pinching, also those that hold nothing. */
  let pinching = new Set<Side>()
  let base: Grab | null = null
  let hovered: { id: string; at: number } | null = null

  function progress(): Grab | null {
    if (!base) return null
    const [first, second] = [...holders.values()]
    if (first && second) {
      const factor = spread(first.now, second.now) / Math.max(spread(first.start, second.start), CLOSEST)
      return { ...base, doing: 'resize', factor: base.factor * factor }
    }
    if (!first) return base
    const { start, now } = first
    return {
      ...base,
      doing: 'move',
      shift: {
        x: base.shift.x + now.anchor.x - start.anchor.x,
        y: base.shift.y + now.anchor.y - start.anchor.y
      },
      turn: base.turn + wristTurn(start.roll, now.roll)
    }
  }

  /** Counts on from here, because one more or one less hand holds the object. */
  function rebase(): void {
    base = progress()
    for (const holder of holders.values()) holder.start = holder.now
  }

  function follow(cursors: HandCursor[], at: number): void {
    for (const [side, holder] of [...holders]) {
      const cursor = cursors.find((entry) => entry.side === side)
      if (!cursor) {
        if (at - holder.seen <= GRACE_MS) continue
      } else if (cursor.pose === 'pinch' || cursor.pinch >= LOOSE) {
        holder.seen = at
        holder.pinches = holder.pinches.filter((entry) => at - entry.at <= OPENING_MS)
        const opening = holder.pinches.some(({ pinch }) => pinch - cursor.pinch > OPENING)
        holder.pinches.push({ at, pinch: cursor.pinch })
        if (!opening) {
          // Closeness is a rough measure. Steadied, or the size would tremble.
          const closeness = holder.now.closeness + 0.3 * (cursor.closeness - holder.now.closeness)
          holder.now = { ...cursor, closeness }
        }
        continue
      }
      rebase()
      holders.delete(side)
    }
    if (holders.size === 0) base = null
  }

  function look(cursors: HandCursor[], at: number, { pick }: Aim): string | null {
    for (const { pose, pinch, tip } of cursors) {
      if (pose !== 'point' && (pose === 'pinch' || pinch < CLOSING)) continue
      const id = pick(tip)
      if (id) hovered = { id, at }
      if (id) return id
      // Kept a moment, so a tremble at the edge doesn't make the highlight flicker.
      if (hovered && at - hovered.at <= AIM_MS) return hovered.id
    }
    return null
  }

  function close(cursors: HandCursor[], at: number, { pick, selected }: Aim): void {
    const closed = cursors.filter(({ pose }) => pose === 'pinch')
    const fresh = closed.filter(({ side }) => !pinching.has(side))
    pinching = new Set(closed.map(({ side }) => side))
    if (fresh.length === 0) return

    if (!base) {
      let id: string | null = null
      for (const { tip } of fresh) id ??= pick(tip)
      if (!id && hovered && at - hovered.at <= AIM_MS) id = hovered.id
      const [a, b] = closed
      if (!id && a && b) id = pick(between(a.tip, b.tip)) ?? selected
      if (!id) return
      base = { id, doing: 'move', shift: { x: 0, y: 0 }, turn: 0, factor: 1 }
    } else {
      rebase()
    }
    for (const cursor of closed) {
      if (!holders.has(cursor.side)) {
        holders.set(cursor.side, { seen: at, pinches: [], now: cursor, start: cursor })
      }
    }
  }

  return {
    step(cursors, at, aim) {
      follow(cursors, at)
      const hover = base ? null : look(cursors, at, aim)
      close(cursors, at, aim)
      return { hover: base ? null : hover, grab: progress(), holding: [...holders.keys()] }
    },
    /** Lets go without waiting for the hands. They have to pinch again to grab. */
    drop() {
      holders.clear()
      base = null
      hovered = null
    }
  }
}
