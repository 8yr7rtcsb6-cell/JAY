import { ComputerError } from '../error'
import type { Extracted } from './extract'
import type { ReadReply, ReadRequest } from './reader'

const LONGEST_MS = 60_000

export interface ReaderProcess {
  postMessage: (message: ReadRequest) => void
  kill: () => void
  once(event: 'message', listener: (message: ReadReply) => void): unknown
  once(event: 'exit', listener: () => void): unknown
}
export type ReadDocument = (name: string, bytes: Uint8Array) => Promise<Extracted>

/** A new process for every document, so one that breaks the reader takes nothing along. */
export const createReadDocument = (start: () => ReaderProcess, longest = LONGEST_MS): ReadDocument => (name, bytes) =>
  new Promise((resolve, reject) => {
    const reader = start()
    const end = (finish: () => void): void => {
      clearTimeout(timer)
      reader.kill()
      finish()
    }
    const fail = (message: string): void => end(() => reject(new ComputerError(message)))
    const timer = setTimeout(() => fail('This document took too long to read, so I stopped.'), longest)
    reader.once('message', (reply) => (reply.ok ? end(() => resolve(reply.value)) : fail(reply.message ?? 'I can’t read this file. It may be damaged.')))
    reader.once('exit', () => fail('I can’t read this file. It may be damaged.'))
    reader.postMessage({ name, bytes })
  })
