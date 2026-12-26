import { isLocalEndpoint } from '@shared/endpoint'
import { isCloudModel, parseCloudModel } from '@shared/providers'
import type { ProviderStatus, Settings } from '@shared/types'

/**
 * Who looks at the pictures or reads the documents: the user's choice, or else a model on this computer.
 * Empty when nobody may. A model somewhere else is never chosen for the user.
 */
export function viewerFor(
  chosen: string,
  { endpoint }: Pick<Settings, 'endpoint'>,
  provider: Pick<ProviderStatus, 'vision' | 'activeModel'> | null,
  /** Everybody who could, when not just those that see pictures. */
  able = provider?.vision ?? []
): string {
  if (!provider) return ''
  const { activeModel } = provider
  if (able.includes(chosen)) return chosen
  if (!isLocalEndpoint(endpoint)) return ''
  const local = able.filter((id) => !isCloudModel(id))
  return activeModel && local.includes(activeModel) ? activeModel : (local[0] ?? '')
}

/** Where a picture or document goes when this model gets it. Null means it stays on this computer. */
export function destinationOf(model: string, { endpoint }: Pick<Settings, 'endpoint'>): string | null {
  const cloud = parseCloudModel(model)
  if (cloud) return cloud.provider.company
  return isLocalEndpoint(endpoint) ? null : new URL(endpoint).host
}
