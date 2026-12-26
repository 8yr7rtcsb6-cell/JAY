import { COUNCIL_ROLES, MAX_QUESTION_LENGTH, MIN_MEMBERS } from '@shared/council'
import { RECOMMENDED_MODEL, SECOND_MODEL } from '@shared/defaults'
import type { CouncilSetup } from '@shared/council'
import { isCloudModel } from '@shared/providers'
import { Button } from '@/components/Button'
import { PlanNote } from '@/components/PlanNote'
import { ModelDownload } from '@/components/ModelDownload'
import { ModelOptions } from '@/components/ModelOptions'
import { useCouncilEstimate } from '@/features/chat/ModeSwitch'
import { paidShare } from '@/lib/council'
import { currentSeating, listFormat } from '@/lib/modes'
import { formatMoney } from '@/lib/money'
import { useCouncil } from '@/stores/council'
import { usePlan } from '@/stores/plan'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'

/** Shown when there is no model at all. */
function NeedModel({ online }: { online: boolean }): React.JSX.Element {
  const go = useUi((state) => state.go)
  return (
    <div className="max-w-prose space-y-4">
      {online ? (
        <>
          <p>A council needs a model. This one is free and runs on your computer.</p>
          <ModelDownload model={RECOMMENDED_MODEL} />
        </>
      ) : (
        <p>Ollama isn’t running. Start it to bring the council together.</p>
      )}
      <p className="text-mute">
        Or use a paid service with your own key in{' '}
        <button type="button" onClick={() => go('connections')} className="text-cyan underline underline-offset-3">
          Connections
        </button>
        .
      </p>
    </div>
  )
}

export function CouncilForm(): React.JSX.Element | null {
  const provider = useSystem((state) => state.provider)
  const settings = useSystem((state) => state.settings)
  const setup = settings.council
  const update = useSystem((state) => state.updateSettings)
  const draft = useCouncil((state) => state.draft)
  const { ask, setDraft } = useCouncil.getState()
  const seating = currentSeating(settings, provider)
  const cost = useCouncilEstimate(seating)
  const seats = usePlan((state) => state.access.limits.councilSeats)

  if (!provider) return null
  if (provider.models.length + provider.cloud.length === 0) return <NeedModel online={provider.online} />

  const { members, chair } = seating
  const full = members.length >= seats
  const paid = paidShare(seating)
  const resting = settings.mode === 'eco' && [setup.chair, ...Object.values(setup.seats)].some(isCloudModel)
  const distinct = new Set(members.map(({ model }) => model)).size
  const ready = draft.trim() !== '' && members.length >= MIN_MEMBERS && chair !== ''
  const change = (council: CouncilSetup): void => void update({ council })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) ask(draft.trim(), seating)
      }}
    >
      <textarea
        aria-label="Question for the council"
        placeholder="What should the council work out?"
        value={draft}
        rows={4}
        maxLength={MAX_QUESTION_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }}
        className="field resize-none bg-hull!"
      />

      <fieldset className="mt-6">
        <legend className="mb-2 font-wide text-lg font-semibold">Seats</legend>
        <ul className="divide-y divide-line border-y border-line">
          {COUNCIL_ROLES.map(({ id, name, focus }) => {
            const model = members.find(({ role }) => role === id)?.model ?? ''
            return (
              <li key={id} className="flex items-center gap-4 py-2.5">
                <div className={`min-w-0 flex-1 transition-opacity ${model ? '' : 'opacity-60'}`}>
                  <p className="font-medium">{name}</p>
                  <p className="text-sm text-mute">{focus}</p>
                </div>
                <select
                  aria-label={`${name} model`}
                  value={model}
                  disabled={full && !model}
                  onChange={(event) =>
                    change({ ...setup, seats: { ...setup.seats, [id]: event.target.value } })
                  }
                  className={`field w-48! shrink-0 ${model ? '' : 'text-mute'}`}
                >
                  <option value="">Empty seat</option>
                  <ModelOptions />
                </select>
              </li>
            )
          })}
          <li className="flex items-center gap-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Chair</p>
              <p className="text-sm text-mute">Compares the answers and writes the final one</p>
            </div>
            <select
              aria-label="Chair model"
              value={chair}
              onChange={(event) => change({ ...setup, chair: event.target.value })}
              className="field w-48! shrink-0"
            >
              {!chair && <option value="">Choose a model</option>}
              <ModelOptions />
            </select>
          </li>
        </ul>
        <PlanNote feature="council" className="mt-2">{`Up to ${seats} seats at once. All five belong to JAY Professional.`}</PlanNote>
      </fieldset>

      <div className="mt-4 space-y-3">
        {paid.replies > 0 && (
          <p className="text-sm text-mute">
            This asks for {paid.replies} paid replies on your own API credit
            {cost ? `, usually about ${formatMoney(cost)} together` : ''}. Your question and the members’ answers
            are sent to {listFormat.format(paid.companies)}.
          </p>
        )}
        {resting && (
          <p className="text-sm text-mute">
            Eco Mode is on, so local models sit in for the paid ones you chose. They return when you switch modes.
          </p>
        )}
        {members.length >= MIN_MEMBERS && distinct === 1 && (
          <p className="text-sm text-mute">
            One model fills every seat, so its members share the same blind spots. A second model makes a stronger
            council.
          </p>
        )}
        <div className="flex items-center gap-4">
          <Button primary type="submit" disabled={!ready}>
            Ask the council
          </Button>
          {members.length < MIN_MEMBERS && <p className="text-mute">Fill at least two seats.</p>}
          {members.length >= MIN_MEMBERS && !chair && <p className="text-mute">Choose a chair.</p>}
        </div>
        {provider.models.length === 1 && provider.cloud.length === 0 && (
          <div className="pt-2">
            <ModelDownload model={provider.models.includes(SECOND_MODEL) ? RECOMMENDED_MODEL : SECOND_MODEL} />
          </div>
        )}
      </div>
    </form>
  )
}
