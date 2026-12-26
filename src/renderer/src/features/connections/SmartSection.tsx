import { CLOUD_PROVIDERS, cloudModelId } from '@shared/providers'
import type { CloudState, LimitFallback } from '@shared/types'
import { useSystem } from '@/stores/system'

const FALLBACKS: { id: LimitFallback; label: string; hint: string }[] = [
  { id: 'local', label: 'Use a free local model', hint: 'Nothing more is spent.' },
  {
    id: 'authorised',
    label: 'Try the other authorised AIs, then a local one',
    hint: 'In Council Mode only a local model steps in.'
  },
  { id: 'none', label: 'Stop and tell me', hint: '' }
]

/** Permission for Smart Mode: which paid models JAY may choose without asking. */
export function SmartSection({ providers }: Pick<CloudState, 'providers'>): React.JSX.Element {
  const smart = useSystem((state) => state.settings.smart)
  const update = useSystem((state) => state.updateSettings)
  const models = providers
    .filter(({ connected }) => connected)
    .flatMap(({ id, enabled, models: offered }) =>
      offered
        .filter((model) => enabled.includes(model.id))
        .map((model) => ({
          id: cloudModelId(id, model.id),
          label: model.label,
          service: CLOUD_PROVIDERS.find((info) => info.id === id)?.name ?? id
        }))
    )
  const authorise = (id: string, on: boolean): void => {
    const others = smart.authorised.filter((entry) => entry !== id)
    void update({ smart: { ...smart, authorised: on ? [...others, id] : others } })
  }

  return (
    <section aria-label="Smart Mode" className="space-y-5 border-t border-line py-6">
      <div className="space-y-2">
        <h3 className="font-wide text-lg font-semibold">Smart Mode</h3>
        <p className="text-mute">
          JAY reads the kind and length of your question and picks the cheapest AI that should handle it well. Simple
          questions stay on your computer if it has a model. It uses only the paid models you authorise here.
        </p>
      </div>
      <fieldset>
        <legend className="mb-2">JAY may choose</legend>
        {models.length === 0 ? (
          <p className="text-mute">Connect a service above and tick a model. You can then authorise it here.</p>
        ) : (
          <ul className="space-y-2">
            {models.map(({ id, label, service }) => (
              <li key={id}>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={smart.authorised.includes(id)}
                    onChange={(event) => authorise(id, event.target.checked)}
                    className="size-4 accent-cyan"
                  />
                  <span>
                    {label} <span className="text-sm text-mute">{service}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <fieldset>
        <legend className="mb-2">When a limit is reached</legend>
        <div className="space-y-2">
          {FALLBACKS.map(({ id, label, hint }) => (
            <label key={id} className="flex items-start gap-3">
              <input
                type="radio"
                name="limit-fallback"
                checked={smart.fallback === id}
                onChange={() => void update({ smart: { ...smart, fallback: id } })}
                className="mt-1 size-4 accent-cyan"
              />
              <span>
                {label}
                {hint && <span className="block text-sm text-mute">{hint}</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  )
}
