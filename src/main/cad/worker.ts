import { parentPort, workerData } from 'node:worker_threads'
import { Refused } from './solid'
import { createEngine, type CadTask, type PackedBodies } from './tasks'

export interface CadRequest {
  id: number
  task: CadTask
  bodies: PackedBodies
}

const engine = createEngine()
/** Holds the number of the task that was given up. It can be read while a task still runs, unlike a message. */
const stopped = new Int32Array((workerData as { stopped: SharedArrayBuffer }).stopped)

parentPort?.on('message', ({ id, task, bodies }: CadRequest) => {
  const reply = engine.run(task, bodies, () => {
    if (Atomics.load(stopped, 0) === id) throw new Refused('cancelled')
  })
  const buffers = reply.ok ? reply.files.map(({ buffer, byteLength }) => ({ buffer, byteLength })) : []
  // Small buffers of Node share their memory with others, so only whole ones are handed over.
  parentPort?.postMessage({ id, reply }, [...new Set(buffers.flatMap(({ buffer, byteLength }) => (buffer instanceof ArrayBuffer && buffer.byteLength === byteLength ? [buffer] : [])))])
})
