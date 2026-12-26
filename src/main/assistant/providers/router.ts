import { isLocalEndpoint, LOCAL_ONLY } from '@shared/endpoint'
import { isCloudModel } from '@shared/providers'
import type { Settings } from '@shared/types'
import type { Cloud } from '../../cloud/cloud'
import { ProviderError, type ChatProvider } from './types'

/**
 * Sends each request to Ollama or to a connected service, depending on the model.
 * Eco Mode and local-only mode are enforced here, so nothing in the app can get around them.
 */
export function createRouter(
  local: ChatProvider,
  cloud: Pick<Cloud, 'models' | 'vision' | 'stream'>,
  getSettings: () => Settings
): ChatProvider {
  /** Ollama may run on another computer, and that is out of reach too. */
  const isAway = (): boolean => getSettings().localOnly && !isLocalEndpoint(getSettings().endpoint)
  const free = (): boolean => getSettings().mode === 'eco' || getSettings().localOnly
  return {
    async status() {
      if (isAway()) return { online: false, models: [], cloud: [], vision: [], activeModel: null }
      const status = await local.status()
      const { mode, smart } = getSettings()
      const paid = free() ? [] : cloud.models()
      const isThere = (model: string): boolean => status.models.includes(model) || paid.includes(model)
      const pinned = mode === 'smart' && isThere(smart.pinned) ? smart.pinned : null
      const authorised = mode === 'smart' ? paid.find((model) => smart.authorised.includes(model)) : null
      const vision = free() ? status.vision : [...status.vision, ...cloud.vision()]
      return { ...status, cloud: paid, vision, activeModel: pinned ?? status.activeModel ?? authorised ?? null }
    },
    stream: (request) => {
      if (!isCloudModel(request.model)) {
        if (isAway()) throw new ProviderError('failed', LOCAL_ONLY)
        return local.stream(request)
      }
      if (getSettings().localOnly) throw new ProviderError('failed', LOCAL_ONLY)
      if (getSettings().mode === 'eco') {
        throw new ProviderError('failed', 'Eco Mode is on, so I didn’t use a paid model.')
      }
      return cloud.stream(request)
    },
    pull: (model, signal) => {
      if (getSettings().localOnly) throw new ProviderError('failed', LOCAL_ONLY)
      return local.pull(model, signal)
    }
  }
}
