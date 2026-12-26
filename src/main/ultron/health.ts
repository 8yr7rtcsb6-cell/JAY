import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { HealthCheck, Vital } from '@shared/ultron'

const SAMPLE_MS = 5000
/** Ten minutes. */
const KEPT = 120
const MB = 1024 * 1024
const HEAVY_MB = 2500
const SLOW_MS = 400

export interface Measure {
  /** Percent of one core, over all processes. */
  cpu: number
  bytes: number
}

export interface Health {
  vitals: () => Vital[]
  latest: () => Vital | null
  start: (onSample: () => void) => () => void
  /** Takes one sample now. */
  sample: () => void
}

export function createHealth(measure: () => Measure, now: () => number = Date.now): Health {
  const delay = monitorEventLoopDelay({ resolution: 20 })
  let vitals: Vital[] = []
  const sample = (): void => {
    const { cpu, bytes } = measure()
    // The histogram counts its own 20 ms too.
    const lag = Math.max(0, delay.max / 1e6 - 20)
    delay.reset()
    vitals = [...vitals, { at: now(), cpu, memory: bytes / MB, lag: Number.isFinite(lag) ? lag : 0 }].slice(-KEPT)
  }
  return {
    vitals: () => vitals,
    latest: () => vitals.at(-1) ?? null,
    sample,
    start(onSample) {
      delay.enable()
      const timer = setInterval(() => {
        sample()
        onSample()
      }, SAMPLE_MS)
      return () => {
        clearInterval(timer)
        delay.disable()
      }
    }
  }
}

export interface Situation {
  vitals: readonly Vital[]
  /** Crashes and errors of the last hour that nobody has dealt with. */
  open: number
  crashes: number
  freeBytes: number | null
  /** Null while nobody is signed in. */
  ai: { running: boolean; models: number } | null
  window: 'good' | 'hanging' | 'gone'
  safe: boolean
}

/** Every line is something that was measured. What can't be known says so. */
export function healthChecks({ vitals, open, crashes, freeBytes, ai, window, safe }: Situation): HealthCheck[] {
  const recent = vitals.slice(-12)
  const lag = Math.max(0, ...recent.map((vital) => vital.lag))
  const memory = recent.at(-1)?.memory ?? 0
  const slow = recent.filter((vital) => vital.lag > SLOW_MS).length
  const freeGb = freeBytes === null ? null : freeBytes / 1024 ** 3
  return [
    { id: 'window', label: 'Window', state: window === 'good' ? 'good' : 'bad', detail: window === 'good' ? 'Responding' : window === 'hanging' ? 'Not responding' : 'Closed or crashed' },
    { id: 'core', label: 'Main process', state: slow > 2 ? 'bad' : slow > 0 ? 'watch' : 'good', detail: `Longest wait in the last minute ${Math.round(lag)} ms` },
    { id: 'memory', label: 'Memory', state: memory > HEAVY_MB ? 'watch' : 'good', detail: `${Math.round(memory)} MB in use` },
    { id: 'disk', label: 'Disk', state: freeGb === null ? 'off' : freeGb < 0.5 ? 'bad' : freeGb < 3 ? 'watch' : 'good', detail: freeGb === null ? 'Couldn’t be read' : `${freeGb < 10 ? freeGb.toFixed(1) : Math.round(freeGb)} GB free` },
    { id: 'errors', label: 'Errors', state: crashes > 0 ? 'bad' : open > 0 ? 'watch' : 'good', detail: open === 0 ? 'None in the last hour' : `${open} open from the last hour${crashes > 0 ? `, ${crashes} of them serious` : ''}` },
    { id: 'ai', label: 'Local AI', state: ai === null || !ai.running ? 'off' : 'good', detail: ai === null ? 'Not checked yet' : ai.running ? `Ollama answers, ${ai.models} ${ai.models === 1 ? 'model' : 'models'}` : 'Ollama isn’t running' },
    { id: 'start', label: 'Start', state: safe ? 'bad' : 'good', detail: safe ? 'Safe mode, after several failed starts' : 'Started normally' }
  ]
}
