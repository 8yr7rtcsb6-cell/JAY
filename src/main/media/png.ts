import { crc32 } from 'node:zlib'
import { MediaError } from './error'

const START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Checks that it is a PNG of this size, and writes into it where it came from. */
export function labelPng(bytes: Uint8Array, size: { width: number; height: number }, label: string): Buffer {
  const png = Buffer.from(bytes)
  const headerEnd = 33
  if (png.length < headerEnd || !png.subarray(0, 8).equals(START) || png.readUInt32BE(16) !== size.width || png.readUInt32BE(20) !== size.height) {
    throw new MediaError('The picture came out damaged. Try again.')
  }
  const content = Buffer.concat([Buffer.from('tEXtComment\0', 'latin1'), Buffer.from(label, 'latin1')])
  const chunk = Buffer.alloc(content.length + 8)
  chunk.writeUInt32BE(content.length - 4, 0)
  content.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(content), content.length + 4)
  return Buffer.concat([png.subarray(0, headerEnd), chunk, png.subarray(headerEnd)])
}
