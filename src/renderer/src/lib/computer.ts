import type { DrawnQuality } from '@shared/look'

export interface Computer {
  /** What draws the picture, as the graphics driver names it. */
  renderer: string
  /** Threads of the processor. */
  threads: number
  /** Undefined when the browser doesn't say. */
  memoryGb: number | undefined
}

/** Without a graphics card the processor draws every pixel itself. */
const NO_CARD = /swiftshader|llvmpipe|softpipe|basic render|software/i
/** Built into older processors. Newer ones are called Iris Xe or Arc. */
const SMALL_CARD = /intel.*\b(?:u?hd) graphics/i

/** The 3D quality a computer can draw without stuttering. */
export function qualityFor({ renderer, threads, memoryGb }: Computer): DrawnQuality {
  const isSmall = NO_CARD.test(renderer) || SMALL_CARD.test(renderer) || threads <= 4 || (memoryGb !== undefined && memoryGb <= 4)
  return isSmall ? 'fast' : 'balanced'
}
