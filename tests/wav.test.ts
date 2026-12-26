import { expect, it } from 'vitest'
import { encodeWav } from '../src/main/voice/wav'

it('writes a valid header and clips loud samples', () => {
  const wav = encodeWav(Float32Array.of(0, 1, -2), 16_000)
  const view = new DataView(wav.buffer)
  expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF')
  expect(view.getUint32(4, true)).toBe(wav.length - 8)
  expect(view.getUint32(24, true)).toBe(16_000)
  expect([0, 1, 2].map((index) => view.getInt16(44 + index * 2, true))).toEqual([0, 32767, -32767])
})
