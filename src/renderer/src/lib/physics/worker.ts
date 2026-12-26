import { compare, simulate } from './engine'
import type { FromWorker, ToWorker } from './types'

/** Runs next to the window, so a heavy calculation never makes it stutter. */
const send = (message: FromWorker, transfer: Transferable[] = []): void => self.postMessage(message, { transfer })

/** A newer job of the same kind replaces the one that is running. */
const latest = { run: 0, compare: 0 }
/** Lets waiting messages in. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

self.onmessage = async ({ data }: MessageEvent<ToWorker>): Promise<void> => {
  const { type, job, plan } = data
  latest[type] = job
  try {
    if (type === 'compare') {
      send({ type: 'compared', job, comparison: await compare(plan) })
      return
    }
    const run = simulate(plan)
    for (;;) {
      const next = await run.next()
      if (latest.run !== job) return void (await run.return({ overlaps: [], problem: null }))
      if (next.done) return send({ type: 'done', job, summary: next.value })
      send({ type: 'chunk', job, chunk: next.value }, [next.value.frames.buffer])
      await breathe()
    }
  } catch (error) {
    console.error('A simulation failed', error)
    send({ type: 'failed', job, message: 'This set-up can’t be calculated. Take away what you added last and try again.' })
  }
}
