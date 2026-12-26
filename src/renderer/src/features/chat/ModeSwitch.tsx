import { useEffect, useState } from 'react'
import { MIN_MEMBERS, type CouncilSeating } from '@shared/council'
import { isLocalEndpoint } from '@shared/endpoint'
import { modelLabel } from '@shared/providers'
import { MODES } from '@shared/types'
import { paidShare } from '@/lib/council'
import { authorisedNow, currentSeating, MODE_NAMES } from '@/lib/modes'
import { formatMoney } from '@/lib/money'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'

/** What a council with these seats usually costs. Undefined until known. */
export function useCouncilEstimate(seating: CouncilSeating): number | null | undefined {
  const [estimate, setEstimate] = useState<{ key: string; cost: number | null }>()
  const ready = seating.members.length >= MIN_MEMBERS && seating.chair !== ''
  const key = JSON.stringify({ members: seating.members, chair: seating.chair })
  useEffect(() => {
    if (!ready) return
    let current = true
    window.jay.council.estimate(JSON.parse(key) as CouncilSeating).then(
      (cost) => current && setEstimate({ key, cost }),
      () => undefined
    )
    return () => {
      current = false
    }
  }, [key, ready])
  return estimate?.key === key ? estimate.cost : undefined
}

function LinkButton({ to, children }: { to: 'connections' | 'council'; children: string }): React.JSX.Element {
  const go = useUi((state) => state.go)
  return (
    <button
      type="button"
      onClick={() => go(to)}
      className="text-cyan underline-offset-3 hover:underline"
    >
      {children}
    </button>
  )
}

function EcoNote(): React.JSX.Element {
  const endpoint = useSystem((state) => state.settings.endpoint)
  return <>Free. {isLocalEndpoint(endpoint) ? 'Only uses AI on this computer.' : 'Only uses your own Ollama server.'}</>
}

function SmartNote(): React.JSX.Element {
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const { pinned } = settings.smart
  if (pinned && provider && [...provider.models, ...provider.cloud].includes(pinned)) {
    return <>Always uses {modelLabel(pinned)}.</>
  }
  const count = authorisedNow(settings, provider).length
  return count === 0 ? (
    <>
      Stays free until you <LinkButton to="connections">authorise a paid AI</LinkButton>.
    </>
  ) : (
    <>
      Picks from your local AI and {count} paid {count === 1 ? 'model' : 'models'}.{' '}
      <LinkButton to="connections">Change</LinkButton>
    </>
  )
}

function CouncilNote(): React.JSX.Element {
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const seating = currentSeating(settings, provider)
  const cost = useCouncilEstimate(seating)
  const { members } = seating
  if (members.length < MIN_MEMBERS) {
    return (
      <>
        Needs two specialists. <LinkButton to="council">Fill the seats</LinkButton>
      </>
    )
  }
  const paid = paidShare(seating).replies > 0
  const price = !paid ? ', free' : cost ? `, about ${formatMoney(cost)} a question` : cost === null ? ', cost unknown' : ''
  return (
    <>
      {members.length} specialists{price}. <LinkButton to="council">Seats</LinkButton>
    </>
  )
}

/** Decides who may answer. The main process enforces it. */
export function ModeSwitch(): React.JSX.Element {
  const mode = useSystem((state) => state.settings.mode)
  const update = useSystem((state) => state.updateSettings)
  return (
    <div className="flex items-center gap-4">
      <fieldset className="flex shrink-0 rounded-lg bg-hull p-0.5">
        <legend className="sr-only">Mode</legend>
        {MODES.map((id) => (
          <label
            key={id}
            className="cursor-pointer rounded-md px-3 py-1 text-sm text-mute transition-colors hover:text-ink has-checked:bg-raised has-checked:text-cyan has-focus-visible:outline-2 has-focus-visible:outline-cyan"
          >
            <input
              type="radio"
              name="mode"
              value={id}
              checked={mode === id}
              onChange={() => void update({ mode: id })}
              className="sr-only"
            />
            {MODE_NAMES[id]}
          </label>
        ))}
      </fieldset>
      <p key={mode} className="min-w-0 animate-enter text-sm text-mute">
        {mode === 'eco' && <EcoNote />}
        {mode === 'smart' && <SmartNote />}
        {mode === 'council' && <CouncilNote />}
      </p>
    </div>
  )
}
