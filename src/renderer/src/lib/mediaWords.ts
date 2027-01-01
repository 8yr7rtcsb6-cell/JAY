import type { MediaKind } from '@shared/media'

const LEAD = /^(?:(?:hey|ok|okay|hi)[, ]+)?(?:jay[,:]? +)?(?:(?:please|now|then|and) +)*(?:(?:can|could|would|will) you (?:please )?)?/i
const PICTURE = String.raw`picture|image|photo|photograph|painting|illustration`
const VIDEO = String.raw`video|clip|movie|animation`
const ASKED = new RegExp(
  String.raw`^(?:make|create|generate|produce|render|draw|paint|imagine) (?:me )?(?:an? |another |one )(?:(\d{1,2})[- ]seconds? (?:long )?)?((?:[a-z-]+ ){0,2}?)(${PICTURE}|${VIDEO})(?: that lasts (\d{1,2}) seconds?)?(?:,| of| showing| with| in which| where)+ (.{3,})$`,
  'is'
)

export interface MediaWish {
  kind: MediaKind
  prompt: string
  /** Null when no length was said. */
  seconds: number | null
}

/** Reads "make a picture of a robot". It has to begin like that, so that talking about pictures never makes one. */
export function readMediaWish(text: string): MediaWish | null {
  const match = ASKED.exec(text.trim().replace(LEAD, ''))
  const [, before, style = '', word = '', after, rest = ''] = match ?? []
  if (!match) return null
  const prompt = `${style.trim() ? `${style.trim()} ${word.toLowerCase()} of ` : ''}${rest.trim()}`.replace(/[\s.!?]+$/, '')
  const seconds = before ?? after
  return { kind: new RegExp(`^(?:${VIDEO})$`, 'i').test(word) ? 'video' : 'picture', prompt, seconds: seconds ? Number(seconds) : null }
}
