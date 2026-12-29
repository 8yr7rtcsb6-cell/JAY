import { useEffect, useMemo, useRef, useState } from 'react'
import { CAD_LIMITS, type Point, type Profile } from '@shared/cad'
import { Button } from '@/components/Button'
import { mm } from '@/lib/cad/features'
import { circleFrom, cornersOf, far, gridFor, lookAt, rectangleFrom, snap, STEPS, troubleWith, type Look } from '@/lib/cad/sketch'

type Tool = 'line' | 'rectangle' | 'circle' | 'move'
const TOOLS: Record<Tool, { name: string; hint: string }> = {
  line: { name: 'Lines', hint: 'Click corner after corner. Click the first one again to close the outline.' },
  rectangle: { name: 'Rectangle', hint: 'Drag from one corner to the opposite one.' },
  circle: { name: 'Circle', hint: 'Drag from the middle outwards.' },
  move: { name: 'Move corners', hint: 'Drag a corner. Click a side to add one, or press Delete to remove the marked one.' }
}

interface Drawing {
  points: Point[]
  closed: boolean
  /** A whole shape with exact numbers, until a corner is moved. */
  whole: Profile | null
}
interface Props {
  profile: Profile
  across: string
  up: string
  /** Lines of the part to draw by, in the same view. */
  backdrop: Point[][]
  onDone: (profile: Profile) => void
  onClose: () => void
}

const drawingOf = (profile: Profile): Drawing => ({ points: cornersOf(profile), closed: true, whole: profile.kind === 'path' ? null : profile })
const pathOf = (points: readonly Point[]): string => points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${-y}`).join('')

/** An outline drawn with the mouse. Everything snaps, and every length can still be typed afterwards. */
export function SketchPad({ profile, across, up, backdrop, onDone, onClose }: Props): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ width: 800, height: 500 })
  const [tool, setTool] = useState<Tool>('line')
  const [step, setStep] = useState<number>(1)
  const [past, setPast] = useState<Drawing[]>([])
  const [drawing, setDrawing] = useState<Drawing>(() => drawingOf(profile))
  const [look, setLook] = useState<Look>(() => lookAt([...drawing.points, ...backdrop.flat()], 1.6))
  const [cursor, setCursor] = useState<Point | null>(null)
  const [guides, setGuides] = useState<[Point | null, Point | null]>([null, null])
  const [start, setStart] = useState<Point | null>(null)
  const [held, setHeld] = useState<number | null>(null)
  const [marked, setMarked] = useState<number | null>(null)
  const pan = useRef<{ x: number; y: number; middle: Point } | null>(null)

  useEffect(() => {
    dialog.current?.showModal()
    const svg = area.current
    if (!svg) return
    const watch = new ResizeObserver(() => setSize({ width: svg.clientWidth || 1, height: svg.clientHeight || 1 }))
    watch.observe(svg)
    // React listens to the wheel without being allowed to stop the page from scrolling.
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const box = svg.getBoundingClientRect()
      const [u, v] = [(event.clientX - box.left) / box.width - 0.5, (event.clientY - box.top) / box.height - 0.5]
      setLook(({ middle: [x, y], wide }) => {
        const next = Math.min(20_000, Math.max(1, wide * Math.exp(event.deltaY * 0.0015)))
        const [dx, dy] = [(wide - next) * u, ((wide - next) * v * box.height) / box.width]
        return { middle: [x + dx, y - dy], wide: next }
      })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      watch.disconnect()
      svg.removeEventListener('wheel', onWheel)
    }
  }, [])

  const pixel = look.wide / size.width
  const high = look.wide * (size.height / size.width)
  const [left, top] = [look.middle[0] - look.wide / 2, -look.middle[1] - high / 2]
  const { points, closed, whole } = drawing
  const grid = gridFor(look.wide)
  const trouble = troubleWith(points, closed)
  const lines = useMemo(() => {
    const at = (from: number, wide: number): number[] => Array.from({ length: Math.ceil(wide / grid) + 1 }, (_, i) => (Math.floor(from / grid) + i) * grid)
    return { x: at(left, look.wide), y: at(top, high) }
  }, [left, top, look.wide, high, grid])

  const change = (next: Drawing): void => {
    setPast((entries) => [...entries.slice(-99), drawing])
    setDrawing(next)
  }
  const undo = (): void => {
    const before = past.at(-1)
    if (!before) return
    setPast(past.slice(0, -1))
    setDrawing(before)
    setMarked(null)
  }
  const rawOf = (event: React.PointerEvent): Point => {
    const box = event.currentTarget.getBoundingClientRect()
    return [left + (event.clientX - box.left) * pixel, -(top + (event.clientY - box.top) * pixel)]
  }
  const placeOf = (event: React.PointerEvent): Point => {
    // Only corners that stay where they are give a line to follow.
    const others = tool === 'move' ? points.filter((_, i) => i !== held) : closed ? [] : points
    const found = event.altKey ? { at: rawOf(event).map((value) => Math.round(value * 100) / 100) as Point, guides: [null, null] as [null, null] } : snap(rawOf(event), step, others, pixel * 5)
    setGuides(found.guides)
    return found.at
  }
  const cornerAt = (p: Point): number => points.findIndex((corner) => far(corner, p) < pixel * 9)

  const onDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.button !== 0) {
      pan.current = { x: event.clientX, y: event.clientY, middle: look.middle }
      return
    }
    const at = placeOf(event)
    if (tool === 'line') {
      if (closed) change({ points: [at], closed: false, whole: null })
      else if (points.length >= 3 && cornerAt(rawOf(event)) === 0) change({ points, closed: true, whole: null })
      else if (points.length < CAD_LIMITS.points && !points.some((corner) => far(corner, at) === 0)) change({ points: [...points, at], closed: false, whole: null })
    } else if (tool === 'move') {
      const raw = rawOf(event)
      let index = cornerAt(raw)
      if (index < 0 && closed) {
        index = points.findIndex((a, i) => {
          const b = points[(i + 1) % points.length] ?? a
          const long = far(a, b)
          const share = long === 0 ? -1 : ((raw[0] - a[0]) * (b[0] - a[0]) + (raw[1] - a[1]) * (b[1] - a[1])) / long ** 2
          return share > 0 && share < 1 && far(raw, [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]) < pixel * 6
        })
        if (index >= 0 && points.length < CAD_LIMITS.points) change({ points: points.toSpliced(++index, 0, at), closed, whole: null })
        else index = -1
      } else if (index >= 0) change({ ...drawing })
      setHeld(index < 0 ? null : index)
      setMarked(index < 0 ? null : index)
    } else setStart(at)
  }
  const onMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const from = pan.current
    if (from) {
      setLook((now) => ({ ...now, middle: [from.middle[0] - (event.clientX - from.x) * pixel, from.middle[1] + (event.clientY - from.y) * pixel] }))
      return
    }
    const at = placeOf(event)
    setCursor(at)
    if (held !== null) setDrawing((now) => ({ ...now, points: now.points.with(held, at), whole: null }))
  }
  const dragged = start && cursor ? (tool === 'circle' ? circleFrom(start, cursor) : rectangleFrom(start, cursor)) : null
  const onUp = (): void => {
    pan.current = null
    setHeld(null)
    if (dragged) change(drawingOf(dragged))
    setStart(null)
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') undo()
    else if ((event.key === 'Delete' || event.key === 'Backspace') && marked !== null && points.length > 3 && event.target === area.current) {
      change({ points: points.toSpliced(marked, 1), closed, whole: null })
      setMarked(null)
    } else if (event.key === 'Enter' && !closed && points.length >= 3 && event.target === area.current) change({ points, closed: true, whole: null })
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const shown = dragged ? cornersOf(dragged) : points
  const open = !closed && !dragged
  const rubber = tool === 'line' && open && cursor && shown.length > 0 ? cursor : null
  const label = (a: Point, b: Point): React.JSX.Element | null => {
    const long = far(a, b)
    if (long < pixel * 34) return null
    const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const [nx, ny] = [((b[1] - a[1]) / long) * pixel * 14, (-(b[0] - a[0]) / long) * pixel * 14]
    return (
      <text key={`${a} ${b}`} x={x + nx} y={-(y + ny)} fontSize={pixel * 12} textAnchor="middle" dominantBaseline="middle" className="pointer-events-none fill-ink tabular-nums">
        {mm(long)}
      </text>
    )
  }
  const round = (dragged ?? whole)?.kind === 'circle'
  const labels = round ? [] : [...shown.slice(0, open ? -1 : undefined).map((a, i) => [a, shown[(i + 1) % shown.length] ?? a] as const), ...(rubber ? [[shown.at(-1) ?? rubber, rubber] as const] : [])]

  return (
    <dialog
      ref={dialog}
      aria-label="Draw an outline"
      onClose={onClose}
      onKeyDown={onKeyDown}
      className="m-auto h-[86vh] w-[min(92vw,70rem)] max-w-none overflow-hidden rounded-xl border border-line bg-hull p-0 text-ink backdrop:bg-abyss/70"
    >
      <div className="flex h-full flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
          <div role="group" aria-label="Tool" className="flex">
            {(Object.keys(TOOLS) as Tool[]).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={entry === tool}
                onClick={() => {
                  setTool(entry)
                  setMarked(null)
                }}
                className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan"
              >
                {TOOLS[entry].name}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-mute">
            Snap to
            <select value={step} onChange={(event) => setStep(Number(event.target.value))} className="field w-24 px-1.5! py-1! text-sm">
              {STEPS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry} mm
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex gap-2">
            <Button className="py-1.5! text-sm" disabled={past.length === 0} onClick={undo}>
              Undo
            </Button>
            <Button className="py-1.5! text-sm" onClick={() => setLook(lookAt([...points, ...backdrop.flat()], size.width / size.height))}>
              Show all
            </Button>
            <Button className="py-1.5! text-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button
              primary
              className="py-1.5! text-sm"
              disabled={!closed || trouble !== null}
              onClick={() => {
                onDone(whole ?? { kind: 'path', points })
                dialog.current?.close()
              }}
            >
              Use outline
            </Button>
          </div>
        </div>
        <svg
          ref={area}
          tabIndex={0}
          role="application"
          aria-label={`Drawing area, ${across} across and ${up} up`}
          viewBox={`${left} ${top} ${look.wide} ${high}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => setCursor(null)}
          onContextMenu={(event) => event.preventDefault()}
          className={`min-h-0 w-full flex-1 touch-none bg-abyss outline-none ${tool === 'move' ? 'cursor-default' : 'cursor-crosshair'}`}
        >
          <g className="stroke-line" strokeWidth={pixel * 0.6} opacity={0.55}>
            {lines.x.map((x) => <line key={`x${x}`} x1={x} x2={x} y1={top} y2={top + high} />)}
            {lines.y.map((y) => <line key={`y${y}`} y1={y} y2={y} x1={left} x2={left + look.wide} />)}
          </g>
          <g className="stroke-mute" strokeWidth={pixel} opacity={0.6}>
            <line x1={left} x2={left + look.wide} y1={0} y2={0} />
            <line y1={top} y2={top + high} x1={0} x2={0} />
          </g>
          <g className="fill-none stroke-mute" strokeWidth={pixel} opacity={0.4}>
            {backdrop.map((line, i) => <path key={i} d={pathOf(line)} />)}
          </g>
          <path d={pathOf(shown) + (open ? '' : 'Z')} className={open ? 'fill-none stroke-cyan' : `${trouble ? 'fill-amber/10 stroke-amber' : 'fill-cyan/12 stroke-cyan'}`} strokeWidth={pixel * 2} strokeLinejoin="round" />
          {rubber && <path d={pathOf([shown.at(-1) ?? rubber, rubber])} className="stroke-cyan" strokeWidth={pixel * 1.5} strokeDasharray={`${pixel * 5} ${pixel * 4}`} />}
          {cursor && guides.map((guide, axis) => guide && <path key={axis} d={pathOf([guide, cursor])} className="stroke-mute" strokeWidth={pixel} strokeDasharray={`${pixel * 2} ${pixel * 3}`} />)}
          {shown.length <= 60 && labels.map(([a, b]) => label(a, b))}
          {!round && shown.map((corner, i) => (
            <circle key={i} cx={corner[0]} cy={-corner[1]} r={pixel * (i === marked || (i === 0 && open && points.length >= 3) ? 6 : 4)} className={i === marked ? 'fill-ink' : 'fill-cyan'} />
          ))}
        </svg>
        <p role="status" className="flex justify-between gap-4 border-t border-line px-3 py-2 text-sm text-mute">
          <span className={trouble && closed ? 'text-amber' : ''}>{trouble ?? TOOLS[tool].hint}</span>
          <span className="shrink-0 tabular-nums">
            {round && (dragged ?? whole)?.kind === 'circle' ? `Ø ${mm(2 * far(shown[0] ?? [0, 0], (dragged ?? whole)?.at ?? [0, 0]))}  ` : ''}
            {cursor ? `${across} ${mm(cursor[0])}, ${up} ${mm(cursor[1])} mm` : 'Scroll to zoom, right button to move'}
          </span>
        </p>
      </div>
    </dialog>
  )
}
