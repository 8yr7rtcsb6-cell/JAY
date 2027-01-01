import { inflateRawSync } from 'node:zlib'

const MOST_FILES = 20_000
const LARGEST = 64 * 1024 * 1024

interface Zip {
  names: string[]
  read: (name: string) => string | null
  bytes: (name: string) => Buffer | null
}

/** Reads single files from a zip, which is what Office and OpenDocument files are. Small enough not to need a package. */
export function openZip(bytes: Buffer, largest = LARGEST): Zip {
  // The end record sits in the last 64 KB, behind an optional comment.
  let end = bytes.length - 22
  while (end >= 0 && end > bytes.length - 65_558 && bytes.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error('not a zip')
  const count = bytes.readUInt16LE(end + 10)
  if (count > MOST_FILES) throw new Error('too many files')
  const files = new Map<string, { method: number; packed: number; size: number; at: number }>()
  let place = bytes.readUInt32LE(end + 16)
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(place) !== 0x02014b50) throw new Error('damaged zip')
    const nameLength = bytes.readUInt16LE(place + 28)
    const name = bytes.toString('utf8', place + 46, place + 46 + nameLength)
    files.set(name, { method: bytes.readUInt16LE(place + 10), packed: bytes.readUInt32LE(place + 20), size: bytes.readUInt32LE(place + 24), at: bytes.readUInt32LE(place + 42) })
    place += 46 + nameLength + bytes.readUInt16LE(place + 30) + bytes.readUInt16LE(place + 32)
  }
  let room = largest * 2
  const unpack = (name: string): Buffer | null => {
    const file = files.get(name)
    if (!file) return null
    if (bytes.readUInt32LE(file.at) !== 0x04034b50) throw new Error('damaged zip')
    const start = file.at + 30 + bytes.readUInt16LE(file.at + 26) + bytes.readUInt16LE(file.at + 28)
    const data = bytes.subarray(start, start + file.packed)
    // Never trust the size it claims: a small zip can unpack to gigabytes.
    const text = file.method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.min(largest, room) })
    room -= text.length
    if (room <= 0) throw new Error('too large')
    return text
  }
  return { names: [...files.keys()], bytes: unpack, read: (name) => unpack(name)?.toString('utf8') ?? null }
}
