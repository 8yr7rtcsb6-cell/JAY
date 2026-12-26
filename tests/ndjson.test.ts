import { expect, it } from 'vitest'
import { readNdjson } from '../src/main/assistant/providers/ndjson'

it('survives chunks that split lines and multi-byte characters', async () => {
  const bytes = new TextEncoder().encode('{"a":"é🙂"}\n\n{"a":2}')
  async function* oneByteAtATime(): AsyncGenerator<Uint8Array> {
    for (const byte of bytes) yield Uint8Array.of(byte)
  }
  const values: unknown[] = []
  for await (const value of readNdjson(oneByteAtATime())) values.push(value)
  expect(values).toEqual([{ a: 'é🙂' }, { a: 2 }])
})
