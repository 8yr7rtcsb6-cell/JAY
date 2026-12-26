import { useState } from 'react'
import type { Vital } from '@shared/ultron'

const [WIDTH, HEIGHT] = [300, 64]
/** Ten minutes, one sample every five seconds. */
const SLOTS = 120
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })

interface Props {
  name: string
  vitals: Vital[]
  pick: (vital: Vital) => number
  format: (value: number) => string
  /** The top of the scale is never lower than this, so that small noise looks small. */
  least: number
}

/** One measurement over the last ten minutes. Pointing at the line shows the value at that moment. */
export function Trend({ name, vitals, pick, format, least }: Props): React.JSX.Element {
  const [at, setAt] = useState<number | null>(null)
  const values = vitals.map(pick)
  const top = Math.max(least, ...values) * 1.1
  const x = (index: number): number => ((SLOTS - values.length + index) / (SLOTS - 1)) * WIDTH
  const y = (value: number): number => HEIGHT - 2 - (value / top) * (HEIGHT - 6)
  const chosen = at === null ? undefined : vitals[at]
  const latest = vitals.at(-1)
  const follow = (event: React.PointerEvent<SVGSVGElement>): void => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const slot = Math.round(((event.clientX - left) / width) * (SLOTS - 1)) - (SLOTS - values.length)
    setAt(values.length === 0 ? null : Math.max(0, Math.min(values.length - 1, slot)))
  }
  return (
    <figure className="min-w-0">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-mute">{name}</span>
        <span className="font-medium tabular-nums">{latest ? format(pick(chosen ?? latest)) : 'Measuring…'}</span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={latest ? `${name} over the last ten minutes, now ${format(pick(latest))}, at most ${format(Math.max(...values))}` : name} className="mt-1 h-16 w-full" onPointerMove={follow} onPointerLeave={() => setAt(null)}>
        <line x1={0} x2={WIDTH} y1={HEIGHT - 1} y2={HEIGHT - 1} className="stroke-line" vectorEffect="non-scaling-stroke" />
        <polyline points={values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} fill="none" className="stroke-cyan" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {at !== null && <line x1={x(at)} x2={x(at)} y1={0} y2={HEIGHT} className="stroke-mute" vectorEffect="non-scaling-stroke" />}
      </svg>
      <p aria-hidden className="mt-0.5 flex justify-between text-[12px] text-mute">
        {chosen ? <span className="tabular-nums">{clock.format(chosen.at)}</span> : <><span>10 minutes ago</span><span>now</span></>}
      </p>
    </figure>
  )
}
