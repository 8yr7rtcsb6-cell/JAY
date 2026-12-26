import { useEffect, useRef, useState } from 'react'

const MIN_PANE = 440
const KEY_STEP = 0.02

interface Props {
  /** Width of the left pane, 0 to 1. */
  value: number
  /** Called when a resize is finished, not while dragging. */
  onChange: (value: number) => void
  defaultValue: number
  left: React.ReactNode
  right: React.ReactNode
}

export function SplitView({
  value,
  onChange,
  defaultValue,
  left,
  right
}: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState(value)
  const [dragging, setDragging] = useState(false)

  useEffect(() => setSplit(value), [value])

  const clamp = (next: number): number => {
    const min = MIN_PANE / (ref.current?.clientWidth ?? MIN_PANE * 2)
    return Math.max(min, Math.min(1 - min, next))
  }
  const commit = (next: number): void => {
    const clamped = clamp(next)
    setSplit(clamped)
    onChange(clamped)
  }

  const onPointerMove = (event: React.PointerEvent): void => {
    const box = ref.current?.getBoundingClientRect()
    if (dragging && box) setSplit(clamp((event.clientX - box.left) / box.width))
  }
  const endDrag = (): void => {
    if (!dragging) return
    setDragging(false)
    onChange(split)
  }
  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowLeft') commit(split - KEY_STEP)
    else if (event.key === 'ArrowRight') commit(split + KEY_STEP)
    else if (event.key === 'Home') commit(0)
    else if (event.key === 'End') commit(1)
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={ref}
      className={`grid h-full min-h-0 ${
        dragging
          ? 'cursor-col-resize'
          : 'transition-[grid-template-columns] duration-300 ease-out'
      }`}
      style={{
        gridTemplateColumns: `minmax(${MIN_PANE}px, ${split}fr) 13px minmax(${MIN_PANE}px, ${1 - split}fr)`
      }}
    >
      <div className={`min-h-0 min-w-0 ${dragging ? 'pointer-events-none' : ''}`}>{left}</div>
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize panels"
        aria-orientation="vertical"
        aria-valuenow={Math.round(split * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        title="Drag to resize, double-click to reset"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          setDragging(true)
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => commit(defaultValue)}
        onKeyDown={onKeyDown}
        className="group grid cursor-col-resize touch-none place-items-center rounded-full"
      >
        <span
          className={`w-1 rounded-full transition-all duration-200 group-hover:h-24 group-hover:bg-cyan ${
            dragging ? 'h-24 bg-cyan' : 'h-12 bg-line'
          }`}
        />
      </div>
      <div className="min-h-0 min-w-0">{right}</div>
    </div>
  )
}
