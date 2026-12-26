import { gunzipSync } from 'node:zlib'
import { SkillError } from './error'

const BLOCK = 512
const MOST_FILES = 5000
export const MOST_UNPACKED = 40 * 1024 * 1024

const textAt = (block: Buffer, from: number, length: number): string => {
  const end = block.indexOf(0, from)
  return block.toString('utf8', from, end < 0 || end > from + length ? from + length : end)
}

/** Only plain relative names. Windows reads a backslash, a colon and some names as something else. */
const NAME = /^[^\\:*?"<>|\u0000-\u001f]+$/
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
export const isSafePath = (path: string): boolean =>
  path.length <= 300 && NAME.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !DEVICE.test(part) && !/[. ]$/.test(part))

/**
 * Reads an npm archive in memory. Links and special files are left out, so nothing in it can point
 * elsewhere, and a small archive can't grow without end.
 */
export function readArchive(archive: Uint8Array): Map<string, Buffer> {
  let data: Buffer
  try {
    data = gunzipSync(archive, { maxOutputLength: MOST_UNPACKED })
  } catch {
    throw new SkillError('The package is damaged or far too large.')
  }
  const files = new Map<string, Buffer>()
  let longName: string | null = null
  for (let at = 0; at + BLOCK <= data.length; ) {
    const header = data.subarray(at, at + BLOCK)
    if (header[0] === 0) break
    const size = Number.parseInt(textAt(header, 124, 12).trim() || '0', 8)
    if (!Number.isInteger(size) || size < 0 || at + BLOCK + size > data.length) throw new SkillError('The package is damaged.')
    const kind = String.fromCharCode(header[156] ?? 0)
    const content = data.subarray(at + BLOCK, at + BLOCK + size)
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
    if (kind === 'x') {
      longName = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(content.toString('utf8'))?.[1] ?? null
      continue
    }
    if (kind === 'L') {
      longName = textAt(content, 0, content.length)
      continue
    }
    const prefix = header.toString('latin1', 257, 262) === 'ustar' ? textAt(header, 345, 155) : ''
    const full: string = longName ?? (prefix ? `${prefix}/${textAt(header, 0, 100)}` : textAt(header, 0, 100))
    longName = null
    if (kind !== '0' && kind !== '\0') continue
    // Everything sits in one folder, usually "package".
    const path = full.replace(/^\.\//, '').split('/').slice(1).join('/')
    if (!isSafePath(path)) throw new SkillError('The package has a file with a name that isn’t allowed.')
    files.set(path, content)
    if (files.size > MOST_FILES) throw new SkillError('The package has too many files.')
  }
  return files
}
