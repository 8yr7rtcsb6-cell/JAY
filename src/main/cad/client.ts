import type { Worker } from 'node:worker_threads'
import { cancelled, WorkError } from '../engineering/launch'
import { refused } from '../engineering/messages'
import type { CadAnswer, CadReply, CadTask, PackedBodies } from './tasks'

export interface CadEngine {
  /** One task at a time. `body` is asked only for bodies the engine doesn't have yet. */
  run: (task: CadTask, keys: readonly string[], body: (key: string) => Promise<Uint8Array>, signal: AbortSignal) => Promise<CadAnswer>
  close: () => void
}

const LONGEST_MS = 120_000
/** A task that was given up normally ends at its next step. After this it is ended from outside. */
const PATIENCE_MS = 1500
/** Finished steps make the next change quick, but nobody needs them for hours. */
const IDLE_MS = 5 * 60_000

/** JAY's CAD engine in a thread of its own, started for the first task and ended when it has been idle for a while. */
export function createCadEngine(createWorker: (options: { workerData: unknown; resourceLimits: { maxOldGenerationSizeMb: number } }) => Worker, idle = IDLE_MS): CadEngine {
  interface Running {
    worker: Worker
    stopped: Int32Array
    has: Set<string>
    /** Answers the task that runs now. */
    answer: ((reply: CadReply | null) => void) | null
  }
  let running: Running | null = null
  let count = 0
  let sleep: NodeJS.Timeout | undefined

  const end = (): void => {
    clearTimeout(sleep)
    const ended = running
    running = null
    void ended?.worker.terminate()
    ended?.answer?.(null)
  }
  const start = (): Running => {
    const stopped = new SharedArrayBuffer(4)
    const worker = createWorker({ workerData: { stopped }, resourceLimits: { maxOldGenerationSizeMb: 2048 } })
    const own: Running = { worker, stopped: new Int32Array(stopped), has: new Set(), answer: null }
    worker.on('message', ({ reply }: { reply: CadReply }) => own.answer?.(reply))
    worker.on('error', (error) => {
      console.warn('[jay] CAD engine failed', error.message)
      if (running === own) running = null
      own.answer?.(null)
    })
    worker.unref()
    return own
  }

  return {
    close: end,
    async run(task, keys, body, signal) {
      if (signal.aborted) throw cancelled()
      clearTimeout(sleep)
      const own = (running ??= start())
      const bodies: PackedBodies = await Promise.all(
        [...new Set(keys)].filter((key) => !own.has.has(key)).map(async (key) => ({ key, bytes: await body(key) }))
      )
      if (signal.aborted) throw cancelled()
      const id = ++count
      const reply = await new Promise<CadReply | null>((resolve) => {
        let given: NodeJS.Timeout | undefined
        const limit = setTimeout(() => finish({ ok: false, code: 'too-slow' }, true), LONGEST_MS)
        const stop = (): void => {
          Atomics.store(own.stopped, 0, id)
          given = setTimeout(() => finish({ ok: false, code: 'cancelled' }, true), PATIENCE_MS)
        }
        const finish = (value: CadReply | null, kill = false): void => {
          clearTimeout(limit)
          clearTimeout(given)
          signal.removeEventListener('abort', stop)
          own.answer = null
          if (kill) end()
          resolve(value)
        }
        own.answer = finish
        signal.addEventListener('abort', stop)
        own.worker.postMessage({ id, task, bodies })
      })
      for (const { key } of bodies) own.has.add(key)
      if (running) {
        sleep = setTimeout(end, idle)
        sleep.unref()
      }
      if (signal.aborted) throw cancelled()
      if (!reply) throw new WorkError('This was too much for JAY’s CAD engine. Try something simpler.')
      if (!reply.ok) {
        if (reply.code === 'cancelled') throw cancelled()
        if (reply.detail) console.warn(`[jay] CAD: ${reply.detail.slice(0, 300)}`)
        throw refused(reply.code, reply.part, reply.step)
      }
      return reply
    }
  }
}
