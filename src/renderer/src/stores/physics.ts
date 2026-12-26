import { create } from 'zustand'
import type { Detail } from '@shared/physics'
import { planFor, printOf } from '@/lib/physics/plan'
import { emptyRecording, endOf, extend, type Measure, type Recording } from '@/lib/physics/recording'
import type { Comparison, FromWorker, Note, ToWorker } from '@/lib/physics/types'
import { FRAME_RATE } from '@/lib/physics/types'
import { runLength } from './plan'
import { useStudio } from './studio'

/** Long enough that typing or dragging doesn't start a run for every step. */
const QUIET_MS = 250

export type Shown = 'paths' | 'ghosts' | 'arrows' | 'shapes'
export type PhysicsTab = 'object' | 'links' | 'world'

interface PhysicsState {
  recording: Recording | null
  notes: Note[]
  /** Whether the set-up changed and the new run isn't there yet. */
  waiting: boolean
  problem: string | null
  /** Seconds into the run. Zero is the set-up itself, which is the only thing that can be edited. */
  time: number
  playing: boolean
  /** How fast it plays. One is real time. */
  speed: number
  shown: Record<Shown, boolean>
  graph: boolean
  measure: Measure
  tab: PhysicsTab
  linkId: string | null
  comparison: Comparison | 'busy' | null
  show: (what: Shown) => void
  set: (patch: Partial<Pick<PhysicsState, 'speed' | 'graph' | 'measure' | 'tab' | 'linkId'>>) => void
  /** Keeps the run up to date with the set-up until the returned function is called. */
  watch: () => () => void
  play: () => void
  pause: () => void
  /** Also stops playing. */
  seek: (time: number) => void
  /** Moves on by so many real seconds while playing. */
  tick: (seconds: number) => void
  /** Repeats the run with smaller steps to see how far it can be trusted. */
  compare: () => void
}

export const usePhysics = create<PhysicsState>()((set, get) => {
  let worker: Worker | null = null
  let comparer: Worker | null = null
  let job = 0
  let print = ''
  let timer = 0

  const start = (onMessage: (message: FromWorker) => void, onLost: () => void): Worker => {
    const made = new Worker(new URL('../lib/physics/worker.ts', import.meta.url), { type: 'module' })
    made.onmessage = ({ data }: MessageEvent<FromWorker>) => onMessage(data)
    made.onerror = (event) => {
      console.error('The simulation stopped', event.message)
      onLost()
    }
    return made
  }
  const stopComparing = (): void => {
    comparer?.terminate()
    comparer = null
  }

  const receive = (message: FromWorker): void => {
    if (message.job !== job) return
    const { recording } = get()
    switch (message.type) {
      case 'chunk':
        if (recording) set({ recording: extend(recording, message.chunk) })
        return
      case 'done':
        if (recording) set({ recording: { ...recording, summary: message.summary }, waiting: false, time: Math.min(get().time, endOf(recording)) })
        return
      case 'failed':
        set({ problem: message.message, waiting: false, playing: false })
    }
  }

  const calculate = (): void => {
    const { objects, physics } = useStudio.getState()
    const { plan, notes } = planFor(objects, { ...physics, settings: { ...physics.settings, seconds: runLength(physics.settings.seconds) } })
    const next = printOf(plan)
    if (next === print) return set({ notes, waiting: get().recording?.summary === null })
    print = next
    job++
    stopComparing()
    if (plan.bodies.length === 0) {
      worker?.terminate()
      worker = null
      return set({ recording: null, notes, waiting: false, problem: null, time: 0, playing: false, comparison: null })
    }
    worker ??= start(receive, () => {
      worker = null
      print = ''
      set({ problem: 'The calculation stopped. Change something to try again.', waiting: false, playing: false })
    })
    set({ recording: emptyRecording(plan), notes, waiting: true, problem: null, comparison: null, time: Math.min(get().time, plan.seconds) })
    worker.postMessage({ type: 'run', job, plan } satisfies ToWorker)
  }

  return {
    recording: null,
    notes: [],
    waiting: false,
    problem: null,
    time: 0,
    playing: false,
    speed: 1,
    shown: { paths: true, ghosts: false, arrows: false, shapes: false },
    graph: false,
    measure: 'speed',
    tab: 'object',
    linkId: null,
    comparison: null,

    show: (what) => set({ shown: { ...get().shown, [what]: !get().shown[what] } }),
    set: (patch) => set(patch),

    watch: () => {
      calculate()
      const off = useStudio.subscribe(({ objects, physics, past }, before) => {
        if (objects === before.objects && physics === before.physics) return
        // Another project starts from the beginning.
        if (past.length === 0 && before.objects !== objects) set({ time: 0, playing: false, linkId: null })
        set({ waiting: true })
        clearTimeout(timer)
        timer = window.setTimeout(calculate, QUIET_MS)
      })
      return () => {
        off()
        clearTimeout(timer)
        worker?.terminate()
        worker = null
        stopComparing()
        // The recording can be large, and a new run takes a moment only.
        print = ''
        job++
        set({ recording: null, playing: false, time: 0, waiting: false, comparison: null })
      }
    },

    play: () => {
      const { recording, time } = get()
      if (!recording) return
      const over = recording.summary !== null && time >= endOf(recording) - 0.5 / FRAME_RATE
      set({ playing: true, time: over ? 0 : time })
    },
    pause: () => set({ playing: false }),
    seek: (time) => {
      const { recording } = get()
      set({ playing: false, time: recording ? Math.min(endOf(recording), Math.max(0, time)) : 0 })
    },
    tick: (seconds) => {
      const { recording, time, speed, playing } = get()
      if (!playing || !recording) return
      const end = endOf(recording)
      const next = time + seconds * speed
      // Waits for the calculation when that is slower.
      if (next < end) set({ time: next })
      else set({ time: end, playing: recording.summary === null })
    },

    compare: () => {
      const { recording } = get()
      if (!recording?.summary) return
      stopComparing()
      const mine = job
      set({ comparison: 'busy' })
      const done = (comparison: Comparison | null): void => {
        stopComparing()
        if (mine === job) set({ comparison })
      }
      comparer = start((message) => done(message.type === 'compared' ? message.comparison : null), () => done(null))
      comparer.postMessage({ type: 'compare', job, plan: recording.plan } satisfies ToWorker)
    }
  }
})

export const DETAIL_HINTS: Record<Detail, string> = {
  quick: 'For a first look.',
  normal: 'Good for most set-ups.',
  fine: 'Slower to calculate. For fast or very stiff things.'
}
