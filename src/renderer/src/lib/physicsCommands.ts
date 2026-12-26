import { GRAVITIES, PHYSICS_LIMITS } from '@shared/physics'

/** Plain instructions for the physics sandbox, read without an AI model. */
export type PhysicsCommand = { do: 'play' | 'pause' | 'reset' } | { do: 'gravity'; value: number; label: string }

const RUN = '(?:the |this |that |my )?(?:simulation|simulations|sim|run|animation|physics)'
const PLAY = new RegExp(`^(?:run|start|play|resume|continue|go on with)(?: ${RUN})?(?: again)?$`)
const PAUSE = new RegExp(`^(?:pause|stop|freeze|halt) ${RUN}$|^pause$`)
const RESET = new RegExp(`^(?:reset|rewind|restart) ${RUN}$|^(?:go )?back to (?:the )?start$|^rewind$`)
const OFF = /^(?:turn|switch) (?:off (?:the )?gravity|(?:the )?gravity off)$|^(?:no|zero) gravity$|^(?:remove|disable) (?:the )?gravity$/
const PLACE = /^(?:set |change |make |use |put )?(?:the )?gravity (?:to |of |on |like |as on |from )*(?:the )?(earth|moon|mars|jupiter|zero|nothing|none|normal)$/
const PLACE_FIRST = /^(?:set |use |give me |show (?:it |this )?(?:with |in )|what would happen (?:with|in) )?(?:the )?(earth|moon|mars|jupiter|zero)(?:'s|’s)? gravity$/
const VALUE = /^(?:set |change |make )?(?:the )?gravity (?:to |of )?(\d+(?:[.,]\d+)?)(?: ?(?:m\/s²|m\/s2|m\/s\^2|metres per second squared|meters per second squared))?$/

export function readPhysicsCommand(text: string): PhysicsCommand | null {
  const said = text
    .toLowerCase()
    .trim()
    .replace(/^(?:hey |ok |okay )?jay[,:]?\s+/, '')
    .replace(/^(?:please|can you|could you)\s+/, '')
    .replace(/(?:,? please)?[.!?]*$/, '')
    .trim()
  if (PLAY.test(said)) return { do: 'play' }
  if (PAUSE.test(said)) return { do: 'pause' }
  if (RESET.test(said)) return { do: 'reset' }
  if (OFF.test(said)) return { do: 'gravity', value: 0, label: 'off' }
  const place = (PLACE.exec(said) ?? PLACE_FIRST.exec(said))?.[1]
  if (place) {
    const id = place === 'normal' ? 'earth' : ['zero', 'nothing'].includes(place) ? 'none' : place
    const known = GRAVITIES.find((entry) => entry.id === id)
    if (known) return { do: 'gravity', value: known.value, label: known.value === 0 ? 'off' : `that of ${known.id === 'moon' ? 'the Moon' : known.label}` }
  }
  const value = Number(VALUE.exec(said)?.[1]?.replace(',', '.') ?? NaN)
  return value >= 0 && value <= PHYSICS_LIMITS.gravity ? { do: 'gravity', value, label: `${value} m/s²` } : null
}
