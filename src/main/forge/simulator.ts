import { PACES, type Machine, type MachineStatus, type PathFacts, type ToolPath } from '@shared/forge'
import { ForgeError, stretchTimes } from './gcode'

export interface Simulator {
  status: () => Omit<MachineStatus, 'id'>
  start: (id: string, name: string, facts: PathFacts, path: ToolPath) => void
  pause: () => void
  resume: () => void
  stop: () => void
  setPace: (pace: number) => void
  /** The simulated machine’s own red button. Like the real one it isn’t released from afar. */
  press: () => void
  release: () => void
}

const ROOM = 21
/** Seconds until a heater has done most of the way. */
const WARMING = 40

/** A machine that exists only as a clock. It behaves like a careful one: a stop stays until it is released, and the job is gone. */
export function createSimulator({ kind }: Machine, now: () => number): Simulator {
  let job: { id: string; name: string; facts: PathFacts; seconds: number } | null = null
  let done = 0
  let pace: number = PACES[0]
  let since: number | null = null
  let stopped = false
  let said = ''
  const heat = { nozzle: ROOM, bed: ROOM, at: now() }

  /** Brings everything up to the present moment. */
  const settle = (): void => {
    const time = now()
    const passed = ((time - heat.at) / 1000) * pace
    heat.at = time
    const share = 1 - Math.exp(-passed / WARMING)
    const on = job !== null && !stopped
    heat.nozzle += (((on && job?.facts.nozzle) || ROOM) - heat.nozzle) * share
    heat.bed += (((on && job?.facts.bed) || ROOM) - heat.bed) * share
    if (since === null || !job) return
    done += ((time - since) / 1000) * pace
    since = time
    if (done >= job.seconds) {
      said = `Finished ${job.name}`
      job = null
      since = null
    }
  }
  const need = (condition: boolean, message: string): void => {
    if (!condition) throw new ForgeError(message)
  }

  return {
    status() {
      settle()
      const temperatures =
        kind === 'printer'
          ? [
              { name: 'Nozzle', now: heat.nozzle, target: job && !stopped ? job.facts.nozzle : 0 },
              { name: 'Bed', now: heat.bed, target: job && !stopped ? job.facts.bed : 0 }
            ]
          : []
      const simulation = { pace, stopped }
      if (stopped) return { state: 'fault', message: 'Its emergency stop is pressed. Release it at the machine.', work: null, temperatures, simulation }
      if (!job) return { state: 'idle', message: said, work: null, temperatures, simulation }
      return {
        state: since === null ? 'paused' : 'running',
        message: '',
        work: { job: job.id, name: job.name, progress: Math.min(1, done / job.seconds), elapsed: done, left: job.seconds - done },
        temperatures,
        simulation
      }
    },
    start(id, name, facts, path) {
      settle()
      need(!stopped, 'The emergency stop is pressed. Release it at the machine first.')
      need(job === null, 'The machine is still working.')
      const seconds = stretchTimes(path, facts.seconds).at(-1) ?? 0
      job = { id, name, facts, seconds: Math.max(1, seconds) }
      ;[done, since, said] = [0, now(), '']
    },
    pause() {
      settle()
      need(job !== null && since !== null, 'There is nothing to pause.')
      since = null
    },
    resume() {
      settle()
      need(job !== null && since === null && !stopped, 'There is nothing to continue.')
      since = now()
    },
    stop() {
      settle()
      need(job !== null, 'There is nothing to stop.')
      ;[job, since, said] = [null, null, 'Stopped before the end']
    },
    setPace(next) {
      settle()
      pace = next
    },
    press() {
      settle()
      ;[job, since, stopped, said] = [null, null, true, '']
    },
    release() {
      settle()
      ;[stopped, said] = [false, '']
    }
  }
}
