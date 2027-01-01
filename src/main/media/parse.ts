import { LEVEL_IDS, PACK_IDS, PROMPT_MAX, SEED_MOST, SHAPES, VIDEO_SECONDS, type MediaItem, type MediaRequest, type PackId } from '@shared/media'
import { isRecord } from '../services/guards'

const ID = /^[0-9a-f-]{36}$/
const fail = (what: string): never => {
  throw new TypeError(`Invalid ${what}`)
}
const whole = (value: unknown, most: number): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= most

export const parseMediaId = (value: unknown): string => (typeof value === 'string' && ID.test(value) ? value : fail('id'))
export const parsePack = (value: unknown): PackId => PACK_IDS.find((id) => id === value) ?? fail('download')

export function parseMediaRequest(value: unknown): MediaRequest {
  if (!isRecord(value)) return fail('request')
  const { prompt, from, seed } = value
  const kind = value['kind'] === 'picture' || value['kind'] === 'video' ? value['kind'] : fail('kind')
  return {
    kind,
    prompt: typeof prompt === 'string' && prompt.trim() !== '' && prompt.length <= PROMPT_MAX ? prompt.trim() : fail('description'),
    shape: SHAPES.find(({ id }) => id === value['shape'])?.id ?? fail('shape'),
    level: LEVEL_IDS.find((id) => id === value['level']) ?? fail('quality'),
    seconds: kind === 'picture' ? 0 : (VIDEO_SECONDS.find((entry) => entry === value['seconds']) ?? fail('length')),
    from: from === null || kind === 'picture' ? null : parseMediaId(from),
    seed: seed === null ? null : whole(seed, SEED_MOST) ? seed : fail('number')
  }
}

/** For the list on disk. Null for an entry JAY can't use. */
export function parseMediaItem(value: unknown): MediaItem | null {
  if (!isRecord(value)) return null
  const { id, kind, prompt, width, height, seconds, seed, from, madeAt, took, bytes } = value
  const level = LEVEL_IDS.find((entry) => entry === value['level'])
  if (typeof id !== 'string' || !ID.test(id) || (kind !== 'picture' && kind !== 'video') || typeof prompt !== 'string' || !level) return null
  if (!whole(width, 8192) || !whole(height, 8192) || !whole(seconds, 600) || !whole(seed, SEED_MOST) || !whole(madeAt, Number.MAX_SAFE_INTEGER) || !whole(took, 1e9) || !whole(bytes, Number.MAX_SAFE_INTEGER)) return null
  return { id, kind, prompt: prompt.slice(0, PROMPT_MAX), width, height, seconds, level, seed, from: typeof from === 'string' && ID.test(from) ? from : null, madeAt, took, bytes }
}
