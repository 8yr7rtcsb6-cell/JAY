/** The process a skill runs in. It holds the engine, passes messages on and ends after one run. */
import { runInSandbox, type WebAnswer } from './engine'
import type { FromSandbox, ToSandbox } from './client'

const open = new Map<number, { resolve: (answer: WebAnswer) => void; reject: (error: Error) => void }>()
let next = 1
const send = (message: FromSandbox): void => process.parentPort.postMessage(message)

process.parentPort.on('message', ({ data }: { data: ToSandbox }) => {
  if (data.type === 'answer') {
    const waiting = open.get(data.id)
    open.delete(data.id)
    if (data.answer) waiting?.resolve(data.answer)
    else waiting?.reject(new Error(data.error))
    return
  }
  runInSandbox(data.job, (request) =>
    new Promise((resolve, reject) => {
      const id = next++
      open.set(id, { resolve, reject })
      send({ type: 'web', id, request })
    })
  ).then(
    (result) => send({ type: 'result', result }),
    (error: unknown) => send({ type: 'result', result: { ok: false, error: error instanceof Error ? error.message : 'The sandbox failed.', log: [] } })
  )
})
