import type { Worker } from 'node:worker_threads'
import { ForgeError } from './gcode'
import type { Compute, Task, TaskReply, TaskResult } from './tasks'

const LONGEST_MS = 120_000

/** Runs each task in a thread of its own, so a huge file never freezes JAY and can be given up. */
export const createCompute = (createWorker: () => Worker): Compute =>
  <T extends Task>(task: T) =>
    new Promise<TaskResult[T['do']]>((resolve, reject) => {
      const worker = createWorker()
      const end = (finish: () => void): void => {
        clearTimeout(timer)
        void worker.terminate()
        finish()
      }
      const timer = setTimeout(() => end(() => reject(new ForgeError('This took longer than two minutes, so JAY stopped it. Try something simpler.'))), LONGEST_MS)
      worker.on('message', (reply: TaskReply) =>
        end(() => (reply.ok ? resolve(reply.value as TaskResult[T['do']]) : reject(new ForgeError(reply.message))))
      )
      worker.on('error', (error) => {
        console.warn('[jay] forge worker failed', error.message)
        end(() => reject(new ForgeError('JAY ran out of room for this file. Try something simpler.')))
      })
      worker.postMessage(task)
    })
