import { useRef, useState } from 'react'
import type { TimelineEvent } from '@shared/physics'
import { rootOf, setupOf } from '@/lib/physics/plan'
import { endOf } from '@/lib/physics/recording'
import { withBody, withEvent } from '@/lib/physics/setup'
import type { Impact } from '@/lib/physics/types'
import { usePhysics } from '@/stores/physics'
import { runLength } from '@/stores/plan'
import { useStudio } from '@/stores/studio'

/** Drawing every one of hundreds of impacts would be one solid bar anyway. */
const MOST_TICKS = 150
const DRAG_START = 3
const round = (time: number): number => Math.round(time * 100) / 100

export const describeEvent = (event: TimelineEvent, nameOf: (id: string) => string): string =>
  event.do === 'push' ? `Push ${nameOf(event.what)}` : event.do === 'motor' ? `Motor of ${nameOf(event.what)}` : `Let go of ${nameOf(event.what)}`

interface MarkProps {
  at: number
  /** Seconds. */
  lasts?: number
  seconds: number
  label: string
  chosen: boolean
  className: string
  onPick: () => void
  onMove: (at: number) => void
}

/** Something on the timeline that can be picked, dragged, or moved with the arrow keys. */
function Mark({ at, lasts, seconds, label, chosen, className, onPick, onMove }: MarkProps): React.JSX.Element {
  const [dragged, setDragged] = useState<number | null>(null)
  const start = useRef<{ x: number; width: number } | null>(null)
  const shownAt = dragged ?? at
  const clamp = (time: number): number => round(Math.min(seconds, Math.max(0, time)))
  return (
    <button
      type="button"
      title={`${label}, ${shownAt.toFixed(2)} s`}
      aria-label={`${label} at ${shownAt.toFixed(2)} seconds`}
      aria-pressed={chosen}
      onClick={onPick}
      onKeyDown={(event) => {
        const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!way) return
        event.preventDefault()
        event.stopPropagation()
        onMove(clamp(at + way * (event.shiftKey ? 0.5 : 0.05)))
      }}
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { x: event.clientX, width: event.currentTarget.parentElement?.clientWidth ?? 1 }
      }}
      onPointerMove={(event) => {
        if (!start.current) return
        const way = event.clientX - start.current.x
        if (dragged !== null || Math.abs(way) > DRAG_START) setDragged(clamp(at + (way / start.current.width) * seconds))
      }}
      onPointerUp={() => {
        if (dragged !== null && dragged !== at) onMove(dragged)
        start.current = null
        setDragged(null)
      }}
      onPointerCancel={() => {
        start.current = null
        setDragged(null)
      }}
      className={`absolute top-1/2 -translate-y-1/2 cursor-ew-resize touch-none ${lasts ? '' : '-translate-x-1/2'} ${className}`}
      style={{ left: `${(shownAt / seconds) * 100}%`, ...(lasts ? { width: `max(10px, ${(Math.min(lasts, seconds - shownAt) / seconds) * 100}%)` } : {}) }}
    />
  )
}

const Lane = ({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element => (
  <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
    <span className="truncate text-xs text-mute">{label}</span>
    <div role="group" aria-label={label} className="relative h-5 rounded bg-abyss/60">
      {children}
    </div>
  </div>
)

function Ticks({ impacts, seconds, end }: { impacts: Impact[]; seconds: number; end: number }): React.JSX.Element {
  const loudest = impacts.reduce((most, { speed }) => Math.max(most, speed), 1)
  const listed = impacts.length <= MOST_TICKS ? impacts : impacts.toSorted((a, b) => b.speed - a.speed).slice(0, MOST_TICKS)
  return (
    <>
      <span className="absolute inset-y-0 left-0 rounded bg-raised/60" style={{ width: `${(end / seconds) * 100}%` }} />
      {listed.map(({ at, speed }, index) => (
        <span key={index} aria-hidden className="absolute bottom-0 w-0.5 rounded-t bg-ink" style={{ left: `${(at / seconds) * 100}%`, height: `${20 + 80 * Math.sqrt(speed / loudest)}%`, opacity: 0.5 + 0.5 * (speed / loudest) }} />
      ))}
    </>
  )
}

/** Time from left to right: where the run is, what happened, and what is planned. */
export function Timeline(): React.JSX.Element | null {
  const recording = usePhysics((state) => state.recording)
  const time = usePhysics((state) => state.time)
  const linkId = usePhysics((state) => state.linkId)
  const seconds = useStudio((state) => runLength(state.physics.settings.seconds))
  const { objects, physics, selectedIds, select, setPhysics } = useStudio()
  const { seek, set } = usePhysics.getState()
  const trackRef = useRef<HTMLDivElement>(null)
  if (!recording) return null

  const seekTo = (clientX: number): void => {
    const box = trackRef.current?.getBoundingClientRect()
    if (box) seek(((clientX - box.left) / box.width) * seconds)
  }
  const nameOf = (id: string): string => {
    const link = physics.links.find((entry) => entry.id === id)
    return link ? `the ${link.kind} of ${nameOf(link.b)}` : (objects.find((object) => object.id === id)?.name ?? 'something')
  }
  const root = selectedIds[0] ? rootOf(objects, physics.loose, selectedIds[0]) : null
  const moving = root && setupOf(physics, root).motion === 'path' ? root : null
  const path = moving ? setupOf(physics, moving).path : []
  const end = endOf(recording)
  const marks = Array.from({ length: Math.floor(seconds / tickOf(seconds)) + 1 }, (_, index) => index * tickOf(seconds))

  return (
    <div className="relative space-y-1">
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
        <span className="text-xs text-mute">Time</span>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Time in the run"
          aria-valuemin={0}
          aria-valuemax={seconds}
          aria-valuenow={round(time)}
          aria-valuetext={`${time.toFixed(2)} of ${seconds} seconds`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            seekTo(event.clientX)
          }}
          onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && seekTo(event.clientX)}
          className="relative h-5 cursor-pointer touch-none"
        >
          {marks.map((mark) => (
            <span key={mark} className={`absolute top-0 text-xs text-mute tabular-nums ${mark === 0 ? '' : mark === seconds ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: `${(mark / seconds) * 100}%` }}>
              {round(mark)}
            </span>
          ))}
          <span className="absolute bottom-0 h-0.5 w-full bg-line" />
          <span className="absolute bottom-0 h-0.5 bg-cyan" style={{ width: `${(time / seconds) * 100}%` }} />
        </div>
      </div>
      <Lane label="Impacts">
        <Ticks impacts={recording.impacts} seconds={seconds} end={end} />
      </Lane>
      <Lane label="Events">
        {physics.events.map((event) => {
          const isLink = physics.links.some(({ id }) => id === event.what)
          const chosen = isLink ? linkId === event.what : root !== null && rootOf(objects, physics.loose, event.what) === root
          return (
            <Mark
              key={event.id}
              at={event.at}
              lasts={event.do === 'push' ? event.lasts : undefined}
              seconds={seconds}
              label={describeEvent(event, nameOf)}
              chosen={chosen}
              onPick={() => {
                if (isLink) set({ linkId: event.what, tab: 'links' })
                else {
                  select(event.what)
                  set({ tab: 'object' })
                }
              }}
              onMove={(at) => setPhysics(withEvent(physics, { ...event, at }), `event ${event.id}`)}
              className={`h-3.5 ${event.do === 'push' ? 'rounded' : 'w-3.5 rounded-full'} border-2 ${chosen ? 'border-cyan bg-cyan/50' : 'border-mute bg-raised'}`}
            />
          )
        })}
      </Lane>
      {moving && (
        <Lane label="Positions">
          {path.map((key, index) => (
            <Mark
              key={index}
              at={key.at}
              seconds={seconds}
              label={`Position ${index + 1} of ${nameOf(moving)}`}
              chosen
              onPick={() => seek(key.at)}
              onMove={(at) => setPhysics(withBody(physics, moving, { path: path.map((entry) => (entry === key ? { ...key, at } : entry)).toSorted((a, b) => a.at - b.at) }), `path ${moving}`)}
              className="size-3 rotate-45 border-2 border-cyan bg-cyan/50"
            />
          ))}
        </Lane>
      )}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 left-20">
        <span className="absolute top-3 bottom-0 w-px bg-cyan" style={{ left: `${(time / seconds) * 100}%` }} />
      </span>
    </div>
  )
}

/** Seconds between two numbers on the ruler. */
const tickOf = (seconds: number): number => [0.5, 1, 2, 5, 10].find((step) => seconds / step <= 7) ?? 10
