/** Pictures and videos that JAY makes on this computer. Nothing here knows about a service on the internet. */
export type MediaKind = 'picture' | 'video'

export const SHAPES = [
  { id: 'wide', name: 'Wide' },
  { id: 'tall', name: 'Tall' },
  { id: 'square', name: 'Square' }
] as const
export type ShapeId = (typeof SHAPES)[number]['id']

/**
 * From quick to best. Plans count in these: a plan that has one also has all before it. The sides are
 * what the models were made for, and always a multiple of 32.
 */
export const PICTURE_LEVELS = [
  { id: 'quick', name: 'Quick', about: 'Small, for trying ideas out', wide: [768, 448], square: 512 },
  { id: 'standard', name: 'Standard', about: 'Fills a page', wide: [1280, 736], square: 1024 },
  { id: 'large', name: 'Large', about: 'Full HD', wide: [1920, 1088], square: 1440 },
  { id: 'finest', name: 'Extra large', about: 'For print', wide: [2560, 1440], square: 1920 }
] as const
export const VIDEO_LEVELS = [
  { id: 'quick', name: 'Quick', about: 'Small, for trying ideas out', wide: [640, 352], square: 480 },
  { id: 'standard', name: 'Standard', about: '480p', wide: [832, 480], square: 640 },
  { id: 'large', name: 'Sharp', about: '720p', wide: [1280, 704], square: 960 },
  { id: 'finest', name: 'Finest', about: '720p by the full model, which takes many times longer', wide: [1280, 704], square: 960 }
] as const
export type LevelId = (typeof PICTURE_LEVELS)[number]['id']
export const LEVEL_IDS: readonly LevelId[] = PICTURE_LEVELS.map(({ id }) => id)
export const levelsOf = (kind: MediaKind): typeof PICTURE_LEVELS | typeof VIDEO_LEVELS => (kind === 'picture' ? PICTURE_LEVELS : VIDEO_LEVELS)

export function sizeOf(kind: MediaKind, level: LevelId, shape: ShapeId): { width: number; height: number } {
  const { wide, square } = levelsOf(kind).find(({ id }) => id === level) ?? levelsOf(kind)[0]
  const [long, short] = wide
  return shape === 'square' ? { width: square, height: square } : shape === 'wide' ? { width: long, height: short } : { width: short, height: long }
}

/** What a plan allows. A level of null means none at all. */
export interface MediaLimits {
  picture: LevelId | null
  video: LevelId | null
  videoSeconds: number
}
export const NO_MEDIA: MediaLimits = { picture: null, video: null, videoSeconds: 0 }
export const allowsLevel = (most: LevelId | null, level: LevelId): boolean => most !== null && LEVEL_IDS.indexOf(level) <= LEVEL_IDS.indexOf(most)

export const VIDEO_FPS = 24
/** The model makes this much at once. Anything longer goes on from the last picture of the part before. */
export const PART_SECONDS = 5
export const VIDEO_SECONDS = [2, 5, 10, 15, 20, 30] as const
/** How many pictures each part has. The model wants a multiple of four and one more. */
export function partsOf(seconds: number): number[] {
  const parts: number[] = []
  for (let left = seconds; left > 0; left -= PART_SECONDS) parts.push(Math.min(left, PART_SECONDS) * VIDEO_FPS + 1)
  return parts
}

export const PROMPT_MAX = 1500

export interface MediaRequest {
  kind: MediaKind
  prompt: string
  shape: ShapeId
  level: LevelId
  /** For videos only. */
  seconds: number
  /** One of the user's own pictures from JAY, which the video starts with. */
  from: string | null
  /** The same number with the same words makes the same picture. Null for a new one. */
  seed: number | null
}

export interface MediaItem {
  id: string
  kind: MediaKind
  prompt: string
  width: number
  height: number
  /** 0 for a picture. */
  seconds: number
  level: LevelId
  seed: number
  from: string | null
  madeAt: number
  /** How long it took, in seconds. */
  took: number
  bytes: number
}
export const SEED_MOST = 2 ** 31 - 1

/** What has to be downloaded once. `full` is only for the finest videos. */
export const PACK_IDS = ['engine', 'picture', 'video', 'full'] as const
export type PackId = (typeof PACK_IDS)[number]
export const PACK_NAMES: Record<PackId, string> = { engine: 'the drawing program', picture: 'the picture model', video: 'the video model', full: 'the full video model' }
export const packsFor = (kind: MediaKind, level: LevelId): PackId[] =>
  kind === 'picture' ? ['engine', 'picture'] : level === 'finest' ? ['engine', 'video', 'full'] : ['engine', 'video']

export interface MediaDownload {
  pack: PackId
  completed: number
  total: number
}

/** What is being made right now. */
export interface MediaProgress {
  request: MediaRequest
  startedAt: number
  /** `part` and `parts` count the pieces of a long video. */
  part: number
  parts: number
  /** Between 0 and 1, measured from what the program reports. */
  done: number
  doing: 'starting' | 'drawing' | 'finishing'
}

export interface MediaState {
  /** Why it can't work on this computer at all, or null. */
  unsupported: string | null
  installed: PackId[]
  sizes: Record<PackId, number>
  /** Names of the graphics cards the program can use. Empty means the processor does all the work. Null before it was asked. */
  graphics: string[] | null
  memoryGb: number
  items: MediaItem[]
  download: MediaDownload | null
  progress: MediaProgress | null
}

export type MediaReply<T> = { ok: true; value: T } | { ok: false; message: string; stopped?: true }
