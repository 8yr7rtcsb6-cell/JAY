import { create } from 'zustand'
import { createCalibration, type CalibrationState } from '@/lib/hands/calibration'
import { createGestureReader } from '@/lib/hands/gestures'
import { shapeOf } from '@/lib/hands/shape'
import { createSmoother } from '@/lib/hands/smoothing'
import type { Reading, TrackedHand } from '@/lib/hands/types'
import { useSystem } from './system'

/** Pictures the tracking rate is averaged over. */
const RATE_WINDOW = 20

interface HandsState {
  /** Null while tracking is off. */
  status: 'loading' | 'tracking' | null
  error: string | null
  /** When the latest picture was taken, in milliseconds. */
  at: number
  /** Smoothed joints of the latest picture, for drawing. */
  hands: TrackedHand[]
  reading: Reading
  /** Pictures looked at per second. */
  rate: number
  calibration: CalibrationState | null
  begin: () => void
  ready: () => void
  fail: (error: string) => void
  end: () => void
  receive: (hands: TrackedHand[], at: number, aspect: number) => void
  calibrate: () => void
  cancelCalibration: () => void
}

const NOTHING: Reading = { hands: [], pair: null }

let smooth = createSmoother()
let read = createGestureReader()
let collect = createCalibration()
let times: number[] = []

export const useHands = create<HandsState>()((set, get) => {
  /** The measuring uses joints as they come, because smoothing would drag the last pose along. */
  function measure(hands: TrackedHand[], at: number): void {
    const current = get().calibration
    if (!current) return
    const [hand] = hands
    const calibration = collect(hands.length === 1 && hand ? shapeOf(hand) : null, hand?.side ?? 'right', at)
    if (!calibration.result) return set({ calibration })
    set({ calibration: null })
    void useSystem.getState().updateHands({ calibration: calibration.result })
  }

  return {
    status: null,
    error: null,
    at: 0,
    hands: [],
    reading: NOTHING,
    rate: 0,
    calibration: null,
    begin: () => {
      smooth = createSmoother()
      read = createGestureReader()
      times = []
      set({ status: 'loading', error: null, hands: [], reading: NOTHING, rate: 0 })
    },
    ready: () => set({ status: 'tracking' }),
    fail: (error) => set({ status: null, error, hands: [], reading: NOTHING, calibration: null }),
    end: () => set({ status: null, hands: [], reading: NOTHING, rate: 0, calibration: null }),
    receive: (found, at, aspect) => {
      const { smoothing, sensitivity, calibration } = useSystem.getState().settings.hands
      const hands = smooth(found, at, smoothing)
      times = [...times, at].slice(-RATE_WINDOW)
      const span = at - (times[0] ?? at)
      set({
        at,
        hands,
        reading: read(hands, at, aspect, { sensitivity, calibration }),
        rate: span > 0 ? ((times.length - 1) * 1000) / span : 0
      })
      measure(found, at)
    },
    calibrate: () => {
      collect = createCalibration()
      set({ calibration: { step: 'palm', progress: 0, result: null } })
    },
    cancelCalibration: () => set({ calibration: null })
  }
})
