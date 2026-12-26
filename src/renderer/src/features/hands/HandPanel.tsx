import { useState } from 'react'
import { Button } from '@/components/Button'
import { CALIBRATION_STEPS, type CalibrationState, type CalibrationStep } from '@/lib/hands/calibration'
import type { HandReading, PairReading, Side } from '@/lib/hands/types'
import { useHands } from '@/stores/hands'
import { useSystem } from '@/stores/system'
import { useVision } from '@/stores/vision'
import { HandTuning } from './HandTuning'

const POINTING = {
  up: 'Pointing up',
  down: 'Pointing down',
  left: 'Pointing left',
  right: 'Pointing right',
  camera: 'Pointing at the camera'
}

function describe({ pose, direction, turning }: HandReading): string {
  if (pose === 'pinch') return 'Pinching'
  if (pose === 'point' && direction) return POINTING[direction]
  // Turning the wrist hardly ever keeps the palm open, so it comes before the palm.
  if (turning) return turning > 0 ? 'Turning clockwise' : 'Turning anticlockwise'
  return pose === 'palm' ? 'Open palm' : 'In view'
}

const percent = (value: number): string => `${Math.round(value * 100)}%`
const degrees = (value: number): string => `${Math.round(value) || 0}°`

function Hand({ side }: { side: Side }): React.JSX.Element {
  const reading = useHands((state) => state.reading.hands.find((hand) => hand.side === side))
  return (
    <div className="min-w-0">
      <dt className="text-sm text-mute">{side === 'left' ? 'Left hand' : 'Right hand'}</dt>
      <dd className={reading ? '' : 'text-mute'}>{reading ? describe(reading) : 'Not in view'}</dd>
      <dd className="mt-1 text-sm text-mute tabular-nums">
        <span aria-hidden className="mb-1 block h-1 max-w-32 overflow-hidden rounded-full bg-line">
          <span className="block h-full origin-left bg-cyan" style={{ transform: `scaleX(${reading?.pinch ?? 0})` }} />
        </span>
        {reading ? `Pinch ${percent(reading.pinch)}, wrist ${degrees(reading.roll)}` : ' '}
      </dd>
    </div>
  )
}

function describePair(pair: PairReading | null): string {
  if (!pair) return 'Pinch with both hands'
  if (pair.kind === 'palms') return 'Both palms open'
  return `${percent(pair.scale)} apart, turned ${degrees(pair.angle)}`
}

function Pair(): React.JSX.Element {
  const pair = useHands((state) => state.reading.pair)
  return (
    <div className="min-w-0">
      <dt className="text-sm text-mute">Together</dt>
      <dd className={`tabular-nums ${pair ? '' : 'text-mute'}`}>{describePair(pair)}</dd>
    </div>
  )
}

const INSTRUCTIONS: Record<CalibrationStep, string> = {
  palm: 'Hold up one open hand, fingers spread, palm to the camera.',
  pinch: 'Now touch your thumb with your index finger.',
  fist: 'Now make a fist.'
}

function Calibration({ step, progress }: CalibrationState): React.JSX.Element {
  return (
    <div className="animate-enter space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-mute">
            Step {CALIBRATION_STEPS.indexOf(step) + 1} of {CALIBRATION_STEPS.length}
          </p>
          <p role="status">{INSTRUCTIONS[step]}</p>
        </div>
        <Button onClick={() => useHands.getState().cancelCalibration()}>Cancel</Button>
      </div>
      <div
        role="progressbar"
        aria-label="Hold still"
        aria-valuenow={Math.round(progress * 100)}
        className="h-1 overflow-hidden rounded-full bg-line"
      >
        <div className="h-full origin-left bg-cyan" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <p className="text-sm text-mute">Hold still while the bar fills. Keep the other hand out of view.</p>
    </div>
  )
}

function Rate(): React.JSX.Element {
  const rate = useHands((state) => Math.round(state.rate))
  return <p className="text-sm text-mute tabular-nums">{rate > 0 && `${rate} pictures a second`}</p>
}

/** What JAY reads from the hands right now, beside the camera picture. */
export function HandPanel(): React.JSX.Element | null {
  const live = useVision((state) => state.live)
  const enabled = useSystem((state) => state.settings.hands.enabled)
  const calibrated = useSystem((state) => state.settings.hands.calibration !== null)
  const { status, error } = useHands()
  const calibration = useHands((state) => state.calibration)
  const [tuning, setTuning] = useState(false)
  if (!live || !enabled) return null
  return (
    <section
      aria-label="Hands"
      className="glass mx-auto max-h-[60vh] w-full max-w-2xl animate-enter space-y-3 overflow-y-auto p-4"
    >
      {error && (
        <p role="alert" className="text-sm text-amber">
          {error}
        </p>
      )}
      {status === 'loading' && <p className="animate-pulse text-mute">Getting ready…</p>}
      {status === 'tracking' && calibration && <Calibration {...calibration} />}
      {status === 'tracking' && !calibration && (
        <>
          <dl className="grid grid-cols-3 gap-4">
            <Hand side="left" />
            <Hand side="right" />
            <Pair />
          </dl>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="mr-auto">
              <Rate />
            </div>
            <Button onClick={() => useHands.getState().calibrate()}>{calibrated ? 'Calibrate again' : 'Calibrate'}</Button>
            <Button aria-expanded={tuning} onClick={() => setTuning(!tuning)}>
              Adjust
            </Button>
          </div>
          {tuning && <HandTuning />}
        </>
      )}
    </section>
  )
}
