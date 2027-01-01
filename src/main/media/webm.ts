import { MediaError } from './error'

/**
 * The program writes each part of a long video as a WebM file of its own, in which every picture is a
 * complete VP8 key frame. That makes it possible to join parts without losing any quality, and to
 * take a single picture out, all without another program.
 */
export interface Frames {
  width: number
  height: number
  frames: Uint8Array[]
}

const SEGMENT = 0x18538067
const CLUSTER = 0x1f43b675
/** What is opened to look inside. Everything else is skipped. */
const BOXES = new Set([SEGMENT, CLUSTER, 0xa0])
const BLOCKS = new Set([0xa3, 0xa1])
const UNREADABLE = 'The video came out damaged. Try again.'

/** A number whose first byte says how long it is. An id keeps that mark, a size doesn't. */
function readNumber(bytes: Uint8Array, at: number, keepMark: boolean): { value: number; length: number; isUnknown: boolean } {
  const first = bytes[at] ?? 0
  const length = Math.clz32(first) - 23
  if (length < 1 || length > 8 || at + length > bytes.length) throw new MediaError(UNREADABLE)
  let value = keepMark ? first : first & (0xff >> length)
  let isUnknown = value === 0xff >> length
  for (let index = 1; index < length; index++) {
    const next = bytes[at + index] ?? 0
    isUnknown &&= next === 0xff
    value = value * 256 + next
  }
  return { value, length, isUnknown }
}

/** Every VP8 frame starts like this when it is a key frame, and then says how large it is. */
function sizeOfFrame(frame: Uint8Array): { width: number; height: number } {
  const [tag = 1, , , a, b, c, widthLow = 0, widthHigh = 0, heightLow = 0, heightHigh = 0] = frame
  if ((tag & 1) !== 0 || a !== 0x9d || b !== 0x01 || c !== 0x2a) throw new MediaError(UNREADABLE)
  return { width: (widthLow | (widthHigh << 8)) & 0x3fff, height: (heightLow | (heightHigh << 8)) & 0x3fff }
}

export function readWebm(bytes: Uint8Array): Frames {
  const frames: Uint8Array[] = []
  const walk = (from: number, to: number): void => {
    let at = from
    while (at < to) {
      const id = readNumber(bytes, at, true)
      const size = readNumber(bytes, at + id.length, false)
      const start = at + id.length + size.length
      const end = size.isUnknown ? to : start + size.value
      if (end > to) throw new MediaError(UNREADABLE)
      if (BOXES.has(id.value)) walk(start, end)
      else if (BLOCKS.has(id.value)) frames.push(bytes.subarray(start + readNumber(bytes, start, false).length + 3, end))
      at = end
    }
  }
  walk(0, bytes.length)
  const [first] = frames
  if (!first) throw new MediaError(UNREADABLE)
  const size = sizeOfFrame(first)
  for (const frame of frames) {
    const { width, height } = sizeOfFrame(frame)
    if (width !== size.width || height !== size.height) throw new MediaError(UNREADABLE)
  }
  return { ...size, frames }
}

const numberBytes = (value: number, length: number): Buffer => {
  const out = Buffer.alloc(length)
  out.writeUIntBE(value, Math.max(0, length - 6), Math.min(6, length))
  return out
}
const idBytes = (id: number): Buffer => numberBytes(id, Math.ceil((32 - Math.clz32(id)) / 8))
/** Always eight bytes, so that the place of everything is known before it is written. */
const sizeBytes = (size: number): Buffer => {
  const out = numberBytes(size, 8)
  out[0] = 1
  return out
}
const box = (id: number, ...content: Uint8Array[]): Buffer => {
  const size = content.reduce((sum, { length }) => sum + length, 0)
  return Buffer.concat([idBytes(id), sizeBytes(size), ...content])
}
const whole = (id: number, value: number): Buffer => box(id, numberBytes(value, 6))
const text = (id: number, value: string): Buffer => box(id, Buffer.from(value, 'utf8'))
const real = (id: number, value: number): Buffer => {
  const out = Buffer.alloc(8)
  out.writeDoubleBE(value)
  return box(id, out)
}

/** `label` goes into the file, so that others can tell where it came from. */
export function writeWebm({ width, height, frames }: Frames, fps: number, label: string): Buffer {
  const msOf = (index: number): number => Math.round((index * 1000) / fps)
  const header = box(0x1a45dfa3, whole(0x4286, 1), whole(0x42f7, 1), whole(0x42f2, 4), whole(0x42f3, 8), text(0x4282, 'webm'), whole(0x4287, 2), whole(0x4285, 2))
  const info = box(0x1549a966, whole(0x2ad7b1, 1_000_000), real(0x4489, msOf(frames.length)), text(0x4d80, 'JAY'), text(0x5741, label))
  const track = box(0x1654ae6b, box(0xae, whole(0xd7, 1), whole(0x73c5, 1), whole(0x83, 1), whole(0x9c, 0), text(0x86, 'V_VP8'), whole(0x23e383, Math.round(1e9 / fps)), box(0xe0, whole(0xb0, width), whole(0xba, height))))
  const tags = box(0x1254c367, box(0x7373, box(0x63c0), box(0x67c8, text(0x45a3, 'COMMENT'), text(0x4487, label))))
  // A second each. A player jumps to the start of one.
  const starts = frames.flatMap((_, index) => (index % fps === 0 ? [index] : []))
  const clusters = starts.map((start) =>
    box(
      CLUSTER,
      whole(0xe7, msOf(start)),
      ...frames.slice(start, start + fps).map((frame, offset) => {
        const head = Buffer.from([0x81, 0, 0, 0x80])
        head.writeInt16BE(msOf(start + offset) - msOf(start), 1)
        return box(0xa3, head, frame)
      })
    )
  )
  const cuesAt = (places: number[]): Buffer => box(0x1c53bb6b, ...starts.map((start, index) => box(0xbb, whole(0xb3, msOf(start)), box(0xb7, whole(0xf7, 1), whole(0xf1, places[index] ?? 0)))))
  let place = info.length + track.length + tags.length + cuesAt([]).length
  const places = clusters.map(({ length }) => {
    const at = place
    place += length
    return at
  })
  return Buffer.concat([header, box(SEGMENT, info, track, tags, cuesAt(places), ...clusters)])
}

/** Puts parts one after the other. Each starts with the last picture of the one before, which is left out. */
export function joinFrames(parts: Frames[]): Frames {
  const [first] = parts
  if (!first) throw new MediaError(UNREADABLE)
  if (parts.some(({ width, height }) => width !== first.width || height !== first.height)) throw new MediaError(UNREADABLE)
  return { ...first, frames: parts.flatMap(({ frames }, index) => (index === 0 ? frames : frames.slice(1))) }
}

/** One picture of a video as a WebP file, which is the same VP8 frame in another box. */
export function frameAsWebp(frame: Uint8Array): Buffer {
  const padding = frame.length % 2
  const head = Buffer.alloc(20)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(12 + frame.length + padding, 4)
  head.write('WEBPVP8 ', 8, 'latin1')
  head.writeUInt32LE(frame.length, 16)
  return Buffer.concat([head, frame, Buffer.alloc(padding)])
}
