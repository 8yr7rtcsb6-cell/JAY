import { allowsLevel, levelsOf, PROMPT_MAX, SHAPES, sizeOf, VIDEO_SECONDS, type LevelId, type MediaKind, type MediaState } from '@shared/media'
import { LIMITS, PLAN_IDS, PLAN_SHORT } from '@shared/plans'
import { Button } from '@/components/Button'
import { PlanNote } from '@/components/PlanNote'
import { missingFor, requestOf, useMedia } from '@/stores/media'
import { usePlan } from '@/stores/plan'
import { InstalledDownloads, MissingDownloads } from './Downloads'
import { formatTime } from './time'
import { useMediaFile } from './useMediaFile'

const KINDS: { id: MediaKind; name: string }[] = [
  { id: 'picture', name: 'Picture' },
  { id: 'video', name: 'Video' }
]
const planFor = (fits: (plan: (typeof PLAN_IDS)[number]) => boolean): string => PLAN_SHORT[PLAN_IDS.find(fits) ?? 'enterprise']
const lengthName = (seconds: number): string => `${seconds} seconds`

/** Says plainly what to expect of this computer. */
function Expect({ state, kind, level, seconds }: { state: MediaState; kind: MediaKind; level: LevelId; seconds: number }): React.JSX.Element | null {
  if (!state.installed.includes('engine')) return null
  const before = state.items.find((item) => item.kind === kind && item.level === level && item.seconds === seconds)
  const slow = state.graphics?.length === 0
  return (
    <p className="text-sm text-mute">
      {state.graphics?.[0] ? `Runs on ${state.graphics[0]}.` : slow ? 'JAY found no graphics card it can use, so the processor does all the work.' : ''}{' '}
      {before
        ? `The last one like this took ${formatTime(before.took)}.`
        : slow
          ? kind === 'picture' ? 'A picture can take ten minutes or more.' : 'A quick video can take several minutes for each second, and better ones hours.'
          : ''}
    </p>
  )
}

function StartPicture({ id, onClear }: { id: string; onClear: () => void }): React.JSX.Element {
  const { url } = useMediaFile({ id, kind: 'picture' }, 'preview')
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line p-2">
      {url && <img src={url} alt="" className="h-12 rounded-md" />}
      <span className="flex-1 text-sm">The video starts with this picture.</span>
      <Button className="py-1.5! text-sm" onClick={onClear}>
        Without it
      </Button>
    </div>
  )
}

export function MakeForm({ state }: { state: MediaState }): React.JSX.Element {
  const { draft, error, edit, make } = useMedia()
  const limits = usePlan(({ access }) => access.limits.media)
  const allowed = usePlan(({ access }) => access.premium.media)
  const { kind } = draft
  const request = requestOf(draft)
  const missing = missingFor(state, request)
  const size = sizeOf(kind, request.level, draft.shape)
  const level = levelsOf(kind).find(({ id }) => id === request.level)

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void make()
      }}
    >
      <div role="group" aria-label="What to make" className="grid grid-cols-2 gap-1 rounded-xl border border-line p-1">
        {KINDS.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={kind === id} onClick={() => edit({ kind: id })} className="rounded-lg py-1.5 transition hover:bg-raised aria-pressed:bg-cyan/15 aria-pressed:text-cyan">
            {name}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="mb-2 block">Describe it</span>
        <textarea
          rows={5}
          maxLength={PROMPT_MAX}
          value={draft.prompt}
          onChange={(event) => edit({ prompt: event.target.value })}
          placeholder={kind === 'picture' ? 'A robot arm watering a plant on a sunny windowsill, photograph' : 'A robot arm waters a plant, and the camera slowly moves closer'}
          className="field resize-y"
        />
      </label>
      {kind === 'video' && draft.from && <StartPicture id={draft.from} onClear={() => edit({ from: null })} />}
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="mb-1.5 block text-sm text-mute">Shape</span>
          <select value={draft.shape} onChange={(event) => edit({ shape: SHAPES.find(({ id }) => id === event.target.value)?.id ?? 'wide' })} className="field py-1.5!">
            {SHAPES.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {kind === 'video' && (
          <label>
            <span className="mb-1.5 block text-sm text-mute">Length</span>
            <select value={request.seconds} onChange={(event) => edit({ seconds: Number(event.target.value) })} className="field py-1.5!">
              {VIDEO_SECONDS.map((seconds) => {
                const open = !allowed || seconds <= limits.videoSeconds
                return (
                  <option key={seconds} value={seconds} disabled={!open}>
                    {lengthName(seconds)}
                    {open ? '' : ` (${planFor((plan) => LIMITS[plan].media.videoSeconds >= seconds)})`}
                  </option>
                )
              })}
            </select>
          </label>
        )}
        <label className="col-span-2">
          <span className="mb-1.5 block text-sm text-mute">Quality</span>
          <select value={request.level} onChange={(event) => edit({ level: { ...draft.level, [kind]: event.target.value as LevelId } })} className="field py-1.5!">
            {levelsOf(kind).map(({ id, name }) => {
              const open = !allowed || allowsLevel(limits[kind], id)
              return (
                <option key={id} value={id} disabled={!open}>
                  {name}
                  {open ? '' : ` (${planFor((plan) => allowsLevel(LIMITS[plan].media[kind], id))})`}
                </option>
              )
            })}
          </select>
          <span className="mt-1.5 block text-sm text-mute">
            {level?.about}. {size.width} × {size.height} pixels.
          </span>
        </label>
      </div>
      {!allowed ? (
        <PlanNote feature="media">Making pictures and videos belongs to JAY Maker.</PlanNote>
      ) : missing.length > 0 ? (
        <MissingDownloads state={state} missing={missing} />
      ) : (
        <Button primary type="submit" className="w-full" disabled={!draft.prompt.trim() || state.progress !== null}>
          {kind === 'picture' ? 'Make the picture' : 'Make the video'}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-amber select-text">
          {error}
        </p>
      )}
      {allowed && <Expect state={state} kind={kind} level={request.level} seconds={request.seconds} />}
      <InstalledDownloads state={state} />
    </form>
  )
}
