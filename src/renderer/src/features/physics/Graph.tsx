import { useMemo, useState } from 'react'
import { MEASURES, measure, type Measure, type Recording } from '@/lib/physics/recording'
import { FRAME_RATE } from '@/lib/physics/types'
import { usePhysics } from '@/stores/physics'

const WIDTH = 1000
const HEIGHT = 100
/** More points than this can't be told apart. */
const MOST_POINTS = 600
const STILL = 1

/** A round number at or above the value, so the scale is easy to read. */
export function roundUp(value: number): number {
  if (value <= 0) return 0
  const size = 10 ** Math.floor(Math.log10(value))
  return ([1, 2, 2.5, 5, 10].find((step) => step * size >= value * 0.9999) ?? 10) * size
}

const show = (value: number): string => (Math.abs(value) >= 100 ? Math.round(value).toLocaleString('en') : String(Math.round(value * 100) / 100))

function lineOf(recording: Recording, body: number, what: Measure): { values: number[]; low: number; high: number } {
  const values = Array.from({ length: recording.count }, (_, frame) => measure(recording, body, frame, what))
  const most = values.reduce((a, b) => Math.max(a, b), 0)
  const least = values.reduce((a, b) => Math.min(a, b), 0)
  // Rounding errors of something that stands still aren't worth a line of their own.
  return { values, low: least > -STILL ? 0 : -roundUp(-least), high: roundUp(Math.max(most, STILL)) }
}

/** One value of one object over time. The line under the pointer reads it off anywhere. */
export function Graph({ body }: { body: number }): React.JSX.Element | null {
  const recording = usePhysics((state) => state.recording)
  const what = usePhysics((state) => state.measure)
  const time = usePhysics((state) => state.time)
  const [pointer, setPointer] = useState<number | null>(null)
  const line = useMemo(() => recording && lineOf(recording, body, what), [recording, body, what])
  if (!recording || !line) return null
  const { values, low, high } = line
  const { seconds } = recording.plan
  const frames = seconds * FRAME_RATE
  const y = (value: number): number => HEIGHT - ((value - low) / (high - low)) * HEIGHT
  const step = Math.max(1, Math.ceil(values.length / MOST_POINTS))
  const points = values.flatMap((value, frame) => (frame % step === 0 || frame === values.length - 1 ? [`${((frame / frames) * WIDTH).toFixed(1)},${y(value).toFixed(2)}`] : []))
  const frame = Math.min(values.length - 1, Math.max(0, Math.round((pointer ?? time) * FRAME_RATE)))
  const now = values[frame] ?? 0
  const left = (frame / frames) * 100
  const { label, unit } = MEASURES[what]
  const name = recording.plan.bodies[body]?.name ?? ''

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-2">
          <select
            aria-label="What the graph shows"
            value={what}
            onChange={(event) => {
              const next = (Object.keys(MEASURES) as Measure[]).find((entry) => entry === event.target.value)
              if (next) usePhysics.getState().set({ measure: next })
            }}
            className="rounded-lg bg-raised px-1.5 py-0.5"
          >
            {(Object.keys(MEASURES) as Measure[]).map((entry) => (
              <option key={entry} value={entry}>
                {MEASURES[entry].label}
              </option>
            ))}
          </select>
          <span className="truncate text-mute">of {name}</span>
        </span>
        <output className="shrink-0 tabular-nums" aria-label={`${label} at ${(frame / FRAME_RATE).toFixed(2)} seconds`}>
          <span className="font-medium">{show(now)}</span> {unit} <span className="text-mute">at {(frame / FRAME_RATE).toFixed(2)} s</span>
        </output>
      </figcaption>
      {/* The same columns as the timeline below, so a moment is at the same place in both. */}
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
        <div aria-hidden className="flex flex-col justify-between text-xs leading-none text-mute tabular-nums">
          <span>{show(high)}</span>
          <span>{show(low)}</span>
        </div>
        <div
          className="relative h-20 touch-none"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            setPointer(((event.clientX - box.left) / box.width) * seconds)
          }}
          onPointerLeave={() => setPointer(null)}
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label={`${label} of ${name} over ${seconds} seconds, from ${show(low)} to ${show(high)} ${unit}`}>
            {[high, (high + low) / 2, low].map((value) => (
              <line key={value} x1={0} x2={WIDTH} y1={y(value)} y2={y(value)} vectorEffect="non-scaling-stroke" className="stroke-line" />
            ))}
            {low < 0 && <line x1={0} x2={WIDTH} y1={y(0)} y2={y(0)} vectorEffect="non-scaling-stroke" className="stroke-mute" />}
            <polyline points={points.join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="stroke-cyan" />
          </svg>
          <span className="pointer-events-none absolute inset-y-0 w-px bg-ink/60" style={{ left: `${left}%` }} />
          <span className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full border-2 border-hull bg-cyan" style={{ left: `${left}%`, top: `${y(now)}%` }} />
        </div>
      </div>
    </figure>
  )
}
