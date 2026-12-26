import { CLOUD_PROVIDERS } from '@shared/providers'
import type { CloudState } from '@shared/types'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { ProviderItem } from './ProviderItem'
import { SmartSection } from './SmartSection'
import { spentThisMonth } from './month'

/** Every paid service: its key, its models, and whether Smart Mode may choose them. */
export function Services({ state }: { state: CloudState }): React.JSX.Element {
  const localOnly = useSystem((store) => store.settings.localOnly)
  // Connected services come first, otherwise the order stays the same.
  const items = CLOUD_PROVIDERS.flatMap((info) => {
    const connection = state.providers.find(({ id }) => id === info.id)
    return connection ? [{ info, connection }] : []
  }).sort((a, b) => Number(b.connection.connected) - Number(a.connection.connected))
  return (
    <>
      <div className="mb-6 space-y-2">
        {localOnly && (
          <p role="status" className="rounded-xl border border-line bg-hull px-4 py-3">
            Local-only mode is on, so none of these is used. Your keys stay stored.{' '}
            <button type="button" onClick={() => useUi.getState().openSettings('privacy')} className="text-cyan underline-offset-3 hover:underline">
              Change
            </button>
          </p>
        )}
        <p>
          Copy a key from the service, then press Paste key. JAY reads it straight from the clipboard, checks it, and clears the clipboard. It never appears on screen.
        </p>
        <p className="text-mute">Your keys are encrypted with your account’s own key, and by your computer’s credential store where it has one. The interface never gets them.</p>
      </div>
      <ul>
        {items.map(({ info, connection }) => (
          <ProviderItem key={info.id} info={info} connection={connection} spent={spentThisMonth(state, info.id)} />
        ))}
      </ul>
      <SmartSection providers={state.providers} />
    </>
  )
}
