import { useEffect, useRef } from 'react'
import type { HandCursor } from '@/lib/hands/cursor'
import type { Side } from '@/lib/hands/types'
import { useGrab } from '@/stores/grab'

const GLIDE_MS = 35
const OPEN_SIZE = 44
const CLOSED_SIZE = 16

function Cursor({ side }: { side: Side }): React.JSX.Element {
  const ringRef = useRef<HTMLDivElement>(null)

  // Moved by hand, because React would have to render everything for every picture.
  useEffect(() => {
    const ring = ringRef.current
    if (!ring) return
    let goal: HandCursor | null = null
    let shown: { x: number; y: number } | null = null
    let request = 0
    let last = 0
    const draw = (now: number): void => {
      request = 0
      if (!goal) return
      const share = 1 - Math.exp(-Math.min(now - last, 100) / GLIDE_MS)
      last = now
      shown = shown
        ? { x: shown.x + (goal.tip.x - shown.x) * share, y: shown.y + (goal.tip.y - shown.y) * share }
        : goal.tip
      const size = goal.pose === 'point' ? CLOSED_SIZE : OPEN_SIZE + (CLOSED_SIZE - OPEN_SIZE) * goal.pinch
      ring.style.transform = `translate(${shown.x}px, ${shown.y}px) translate(-50%, -50%)`
      ring.style.width = ring.style.height = `${size}px`
      if (Math.hypot(goal.tip.x - shown.x, goal.tip.y - shown.y) > 0.3) request = requestAnimationFrame(draw)
    }
    const update = (cursors: HandCursor[]): void => {
      goal = cursors.find((cursor) => cursor.side === side) ?? null
      ring.style.opacity = goal ? '1' : '0'
      ring.dataset['pose'] = goal?.pose ?? ''
      if (!goal) shown = null
      else request ||= requestAnimationFrame(draw)
    }
    update(useGrab.getState().cursors)
    const stop = useGrab.subscribe((state, before) => {
      if (state.cursors !== before.cursors) update(state.cursors)
    })
    return () => {
      stop()
      cancelAnimationFrame(request)
    }
  }, [side])

  return (
    <div
      ref={ringRef}
      data-side={side}
      className="absolute top-0 left-0 grid place-items-center rounded-full border-2 border-ink opacity-0 shadow-[0_0_0_1.5px_var(--color-abyss),0_0_14px_var(--color-cyan)] data-[pose=pinch]:border-cyan data-[pose=pinch]:bg-cyan"
    >
      <span className="size-1.5 rounded-full bg-ink" />
    </div>
  )
}

/** Where each hand is in the 3D workspace. The ring closes with the pinch and fills when it holds. */
export function HandCursors(): React.JSX.Element {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <Cursor side="left" />
      <Cursor side="right" />
    </div>
  )
}
