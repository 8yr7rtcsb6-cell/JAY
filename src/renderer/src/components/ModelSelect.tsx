import { useSystem } from '@/stores/system'
import { ModelOptions } from './ModelOptions'

interface Props {
  label: string
  className?: string
}

/** Picks the preferred model on this computer. Eco Mode always uses it. */
export function LocalModelSelect({ label, className = '' }: Props): React.JSX.Element {
  const { models = [] } = useSystem((state) => state.provider) ?? {}
  const saved = useSystem((state) => state.settings.model)
  const update = useSystem((state) => state.updateSettings)
  return (
    <select
      aria-label={label}
      value={models.includes(saved) ? saved : (models[0] ?? '')}
      disabled={models.length === 0}
      onChange={(event) => void update({ model: event.target.value })}
      className={`field ${className}`}
    >
      {models.length === 0 && <option value="">None installed</option>}
      {models.map((name) => (
        <option key={name}>{name}</option>
      ))}
    </select>
  )
}

/** Lets Smart Mode choose, or fixes one model for every message. */
export function SmartModelSelect({ label, className = '' }: Props): React.JSX.Element {
  const provider = useSystem((state) => state.provider)
  const smart = useSystem((state) => state.settings.smart)
  const update = useSystem((state) => state.updateSettings)
  const isThere = [...(provider?.models ?? []), ...(provider?.cloud ?? [])].includes(smart.pinned)
  return (
    <select
      aria-label={label}
      value={isThere ? smart.pinned : ''}
      onChange={(event) => void update({ smart: { ...smart, pinned: event.target.value } })}
      className={`field ${className}`}
    >
      <option value="">JAY chooses</option>
      <ModelOptions />
    </select>
  )
}
