import { readFile, stat } from 'node:fs/promises'
import { SourceMap, type SourceMapPayload } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Frame } from '@shared/ultron'

const MOST_FRAMES = 12
const MOST_LINES = 40
const LINE = /^\s*at (?:(?:async )?(.*?) \()?((?:file:\/\/|https?:\/\/|jay-app:\/\/|\/|[A-Za-z]:[\\/])[^()]*?):(\d+):(\d+)\)?$/

export interface RawFrame {
  name: string
  file: string
  line: number
  column: number
}

export const rawFrames = (stack: string): RawFrame[] =>
  stack.split('\n').slice(0, MOST_LINES).flatMap((text) => {
    const found = LINE.exec(text)
    return found ? [{ name: (found[1] ?? '').slice(0, 80), file: found[2] ?? '', line: Number(found[3]), column: Number(found[4]) }] : []
  })

export type Trace = (stack: string) => Promise<Frame[]>

/** Follows an error back to the lines of JAY's source it came through. Frames of libraries are left out. */
export function createTrace(root: string): Trace {
  const maps = new Map<string, { at: number; map: SourceMap | null }>()

  const mapOf = async (file: string): Promise<SourceMap | null> => {
    const path = `${file}.map`
    const at = await stat(path).then(({ mtimeMs }) => mtimeMs, () => 0)
    const known = maps.get(path)
    if (known?.at === at) return known.map
    const map = at === 0 ? null : await readFile(path, 'utf8').then((text) => new SourceMap(JSON.parse(text) as SourceMapPayload), () => null)
    maps.set(path, { at, map })
    return map
  }
  /** The path in the project, with forward slashes, or null when it isn't JAY's own source. */
  const own = (path: string): string | null => {
    const name = relative(root, path).split(sep).join('/')
    return /^(src|tests|launcher)\//.test(name) ? name : null
  }
  const placeOf = (file: string): string | null => {
    try {
      if (file.startsWith('file://')) return fileURLToPath(file)
      if (!/^(https?|jay-app):/.test(file)) return file
      const { protocol, pathname } = new URL(file)
      const path = decodeURIComponent(pathname).split('/').filter((part) => part !== '..')
      // While developing, the window gets its source from Vite as it is.
      return protocol === 'jay-app:' ? join(root, 'out', 'renderer', ...path) : join(root, 'src', 'renderer', ...path)
    } catch {
      return null
    }
  }

  return async (stack) => {
    const frames: Frame[] = []
    for (const { name, file, line, column } of rawFrames(stack)) {
      const place = placeOf(file)
      if (!place || frames.length >= MOST_FRAMES) continue
      const direct = own(place)
      if (direct) {
        frames.push({ file: direct, line, name })
        continue
      }
      if (!place.startsWith(join(root, 'out') + sep)) continue
      const map = await mapOf(place)
      const found = map?.findEntry(line - 1, column - 1)
      if (!found || !('originalSource' in found) || !found.originalSource) continue
      const source = own(resolve(dirname(place), found.originalSource.replace(/^file:\/\//, '')))
      if (source) frames.push({ file: source, line: found.originalLine + 1, name: name.replace(/^Object\./, '') })
    }
    return frames
  }
}
