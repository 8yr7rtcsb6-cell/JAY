/** Reads one document and ends. Whatever a file does in here, JAY itself goes on. */
import { extract, ExtractError, type Extracted } from './extract'

export interface ReadRequest {
  name: string
  bytes: Uint8Array
}
export type ReadReply = { ok: true; value: Extracted } | { ok: false; message: string | null }

process.parentPort.once('message', ({ data }: { data: ReadRequest }) => {
  extract(data.name, Buffer.from(data.bytes)).then(
    (value): ReadReply => ({ ok: true, value }),
    (error: unknown): ReadReply => {
      if (!(error instanceof ExtractError)) console.warn('[jay] could not read a document', error)
      return { ok: false, message: error instanceof ExtractError ? error.message : null }
    }
  ).then((reply) => process.parentPort.postMessage(reply))
})
