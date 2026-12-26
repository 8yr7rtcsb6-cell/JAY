import { create } from 'zustand'
import { cloudModelId, type CloudProviderId } from '@shared/providers'
import type { CloudChange, CloudCheck, CloudState } from '@shared/types'
import { useSystem } from './system'

type Task = 'connect' | 'test'

interface Store {
  /** Null until loaded. Never holds an API key: those stay in the main process. */
  state: CloudState | null
  busy: Partial<Record<CloudProviderId, Task>>
  /** Outcome of the last connect or test. */
  results: Partial<Record<CloudProviderId, Pick<CloudCheck, 'ok' | 'message'>>>
  refresh: () => Promise<void>
  check: (task: Task, provider: CloudProviderId) => Promise<void>
  disconnect: (provider: CloudProviderId) => Promise<void>
  change: (change: CloudChange) => Promise<void>
}

export const useCloud = create<Store>()((set, get) => {
  /** The model pickers list connected models, so they follow along. */
  const apply = async (state: CloudState): Promise<void> => {
    set({ state })
    // Permission ends when a model is switched off, so switching it on again doesn't bring it back.
    const { settings, updateSettings } = useSystem.getState()
    const { smart } = settings
    const usable = state.providers.flatMap(({ id, connected, enabled }) =>
      connected ? enabled.map((model) => cloudModelId(id, model)) : []
    )
    const authorised = smart.authorised.filter((id) => usable.includes(id))
    if (authorised.length < smart.authorised.length) await updateSettings({ smart: { ...smart, authorised } })
    await useSystem.getState().refreshConnections()
  }
  const setResult = (provider: CloudProviderId, result?: Pick<CloudCheck, 'ok' | 'message'>): void => {
    const { [provider]: _, ...others } = get().results
    set({ results: result ? { ...others, [provider]: result } : others })
  }

  return {
    state: null,
    busy: {},
    results: {},
    refresh: async () => set({ state: await window.jay.cloud.state() }),
    check: async (task, provider) => {
      if (get().busy[provider]) return
      set({ busy: { ...get().busy, [provider]: task } })
      setResult(provider)
      try {
        const { ok, message, state } = await window.jay.cloud[task](provider)
        setResult(provider, { ok, message })
        await apply(state)
      } catch {
        setResult(provider, { ok: false, message: 'JAY couldn’t save this connection. Check that your disk isn’t full.' })
      } finally {
        const { [provider]: _, ...others } = get().busy
        set({ busy: others })
      }
    },
    disconnect: async (provider) => {
      setResult(provider)
      await apply(await window.jay.cloud.disconnect(provider))
    },
    change: async (change) => apply(await window.jay.cloud.change(change))
  }
})
