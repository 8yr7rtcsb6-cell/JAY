import { isLocalEndpoint } from '@shared/endpoint'
import { isCloudModel, modelLabel } from '@shared/providers'
import type { ChatTurn, ProviderStatus, Settings } from '@shared/types'
import { ProviderError } from './providers/types'

type Rules = Pick<Settings, 'smart' | 'endpoint'>

/** Whether a picture for this model stays on this computer. Ollama can also run on another one. */
export const staysHere = (model: string, { endpoint }: Pick<Settings, 'endpoint'>): boolean =>
  !isCloudModel(model) && isLocalEndpoint(endpoint)

/**
 * Which models may look at new pictures, in order. The user's choice comes first.
 * Only a model on this computer can step in, because nobody else was given permission.
 */
export function chooseViewers(
  viewer: string | undefined,
  { vision, activeModel }: ProviderStatus,
  settings: Rules
): string[] {
  if (!viewer) throw new ProviderError('failed', 'Choose who may look at the picture first.')
  if (!vision.includes(viewer)) {
    throw new ProviderError('failed', `${modelLabel(viewer)} can’t look at pictures right now. Show it again and choose another model.`)
  }
  if (!isCloudModel(viewer) || settings.smart.fallback === 'none') return [viewer]
  const local = vision.filter((model) => staysHere(model, settings))
  const standIn = activeModel && local.includes(activeModel) ? activeModel : local[0]
  return standIn ? [viewer, standIn] : [viewer]
}

/**
 * The last check before pictures leave JAY. Permission covers one model and one message:
 * new pictures go to the chosen viewer, and earlier ones only to models on this computer.
 */
export function onlyPermitted(
  turns: ChatTurn[],
  model: string,
  { viewer, vision, settings }: { viewer: string | undefined; vision: string[]; settings: Rules }
): ChatTurn[] {
  const canSee = vision.includes(model)
  const here = staysHere(model, settings)
  return turns.map((turn, index) => {
    const { images, ...rest } = turn
    if (!images?.length) return rest
    const isNew = index === turns.length - 1
    if (canSee && (here || (isNew && model === viewer))) return turn
    return { ...rest, content: `${rest.content}\n\n[The user showed a picture here. You can’t see it. If you need it, ask them to click it above, which shows it again.]` }
  })
}
