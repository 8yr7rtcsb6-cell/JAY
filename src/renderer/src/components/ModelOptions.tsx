import { isLocalEndpoint } from '@shared/endpoint'
import { parseCloudModel } from '@shared/providers'
import { useSystem } from '@/stores/system'

/** The models people can choose, grouped by where they run. Goes inside a `<select>`. */
export function ModelOptions({ only }: { only?: string[] }): React.JSX.Element {
  const provider = useSystem((state) => state.provider)
  const endpoint = useSystem((state) => state.settings.endpoint)
  const allowed = (id: string): boolean => !only || only.includes(id)
  const models = provider?.models.filter(allowed) ?? []
  const cloud = provider?.cloud.filter(allowed) ?? []

  const services = new Map<string, { id: string; model: string }[]>()
  for (const id of cloud) {
    const entry = parseCloudModel(id)
    if (!entry) continue
    const name = `${entry.provider.name} (paid, sent to ${entry.provider.company})`
    services.set(name, [...(services.get(name) ?? []), { id, model: entry.model }])
  }

  return (
    <>
      {models.length > 0 && (
        <optgroup label={isLocalEndpoint(endpoint) ? 'On this computer' : `On ${new URL(endpoint).host}`}>
          {models.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </optgroup>
      )}
      {[...services].map(([name, entries]) => (
        <optgroup key={name} label={name}>
          {entries.map(({ id, model }) => (
            <option key={id} value={id}>
              {model}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}
