import { useEffect, useRef, useState } from 'react'
import { MIN_MEMBERS } from '@shared/council'
import { isCloudModel, modelLabel } from '@shared/providers'
import { SKILL_LIMITS, STAGES, versionOf, type Invention } from '@shared/skills'
import { Button, ConfirmButton } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { ModelOptions } from '@/components/ModelOptions'
import { Switch } from '@/components/Switch'
import { currentSeating } from '@/lib/modes'
import { formatWhen } from '@/lib/time'
import { isAtWork, useSkills } from '@/stores/skills'
import { useSystem } from '@/stores/system'
import { CodeView } from './CodeView'
import { PackageList, Permissions, TestList } from './Details'
import { RunForm } from './RunForm'
import { SubTabs } from '@/components/SubTabs'

const IDEAS = ['Make a QR code for a text or a link', 'Convert between currencies with today’s rates', 'Draw a bar chart from a list of numbers', 'Tell me when the sun sets in a city']

function WishForm(): React.JSX.Element {
  const { wish, problem, skills, inventions } = useSkills()
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const [request, setRequest] = useState(wish.request)
  const [picked, setPicked] = useState('')
  const [council, setCouncil] = useState(false)
  const [packages, setPackages] = useState(true)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus(), [])
  const known = [...(provider?.models ?? []), ...(provider?.cloud ?? [])]
  const model = known.includes(picked) ? picked : (provider?.activeModel ?? known[0] ?? '')
  const seating = currentSeating(settings, provider)
  const mayCouncil = seating.members.length >= MIN_MEMBERS && seating.chair !== null
  const improved = skills.find(({ id }) => id === wish.skill)
  const title = improved && versionOf(improved)?.card.title
  const busy = isAtWork(inventions)
  const submit = (): void => {
    if (!request.trim() || !model) return
    void useSkills.getState().invent({
      request, skill: improved?.id ?? null, model, packages, anyway: false,
      council: council && mayCouncil && seating.chair ? { members: seating.members, chair: seating.chair } : null
    })
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      className="max-w-2xl"
    >
      <label htmlFor="skill-wish" className="mb-2 block text-lg">{title ? `What should be different about ${title}?` : 'What should JAY learn to do?'}</label>
      <textarea
        ref={box}
        id="skill-wish"
        rows={3}
        maxLength={SKILL_LIMITS.request}
        value={request}
        placeholder={title ? 'Also accept a list of texts, one per line' : 'Say what goes in and what should come out'}
        onChange={(event) => setRequest(event.target.value)}
        className="field resize-y"
      />
      {!title && request === '' && (
        <div className="mt-2.5 -ml-2.5 flex flex-wrap">
          {IDEAS.map((idea) => (
            <button key={idea} type="button" onClick={() => setRequest(idea)} className="rounded-lg px-2.5 py-1 text-left text-sm text-mute transition hover:bg-raised hover:text-ink">{idea}</button>
          ))}
        </div>
      )}
      <div className="mt-5 space-y-4">
        <div>
          <label htmlFor="skill-model" className="mb-1 block text-sm text-mute">Model that writes the code</label>
          <select id="skill-model" value={model} onChange={(event) => setPicked(event.target.value)} className="field max-w-md">
            {known.length === 0 && <option value="">No model yet</option>}
            <ModelOptions />
          </select>
          <p className="mt-1.5 text-sm text-mute">
            {model && isCloudModel(model) ? `Your wish, the code and the test results go to this service, and you pay it for up to ${SKILL_LIMITS.replies} replies.` : 'Models made for code do this much better than small everyday ones.'}
          </p>
        </div>
        <Switch
          label="Look for open-source packages"
          hint={settings.localOnly ? 'Local-only mode is on, so JAY writes everything itself.' : 'JAY searches npm with a few general words and reads about the best ones. Without it, JAY writes everything itself.'}
          checked={packages && !settings.localOnly}
          onChange={setPackages}
        />
        {mayCouncil && (
          <Switch label="Ask JAY Council first" hint={`${seating.members.length} seats work out the approach together before the code is written. It takes longer.`} checked={council} onChange={setCouncil} />
        )}
      </div>
      {problem && <p role="alert" className="mt-4 text-amber">{problem}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button type="submit" primary disabled={!request.trim() || !model || busy !== undefined}>{title ? 'Work on it' : 'Invent it'}</Button>
        {title && <Button onClick={() => useSkills.getState().show({ wish: { request: '', skill: null } })}>Make a new skill instead</Button>}
        {busy && (
          <p className="text-mute">
            JAY is working on another skill.{' '}
            <button type="button" onClick={() => useSkills.getState().show({ shown: busy.id })} className="text-cyan underline-offset-3 hover:underline">Show it</button>
          </p>
        )}
      </div>
    </form>
  )
}

const TONE = { waiting: 'text-mute', running: 'text-ink', done: 'text-ink', skipped: 'text-mute', failed: 'text-amber' } as const

function Progress({ invention }: { invention: Invention }): React.JSX.Element {
  return (
    <ol aria-label="Progress" className="space-y-3">
      {STAGES.map(({ id, name }) => {
        const { state, detail } = invention.stages[id]
        return (
          <li key={id} aria-current={state === 'running' ? 'step' : undefined} className={`flex gap-3 ${TONE[state]}`}>
            <span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${state === 'done' ? 'text-cyan' : ''}`}>
              {state === 'done' ? <Icon name="check" /> : state === 'failed' ? <Icon name="close" /> : <span className={`size-2 rounded-full ${state === 'running' ? 'animate-pulse bg-cyan ring-4 ring-cyan/20' : 'border border-mute/60'}`} />}
            </span>
            <span className="min-w-0">
              {name}
              <span className="sr-only">, {state}</span>
              {detail && <span className="block text-sm wrap-anywhere text-mute">{detail}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** What the model writes, as it writes it. */
function LiveText(): React.JSX.Element | null {
  const text = useSkills((state) => state.text)
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [text])
  return (
    <div>
      <p className="mb-2 text-sm text-mute">What the model is writing</p>
      <pre ref={box} tabIndex={0} aria-label="What the model is writing" className="h-80 overflow-auto rounded-xl border border-line bg-hull p-4 font-mono text-[0.85rem] leading-relaxed whitespace-pre-wrap text-ink/85 select-text">{text || <span className="animate-pulse text-mute">Thinking…</span>}</pre>
    </div>
  )
}

function FoundPackages({ invention: { found, draft } }: { invention: Invention }): React.JSX.Element {
  return (
    <div className="space-y-6">
      {draft && draft.results.length > 0 && <PackageList lock={draft.lock} />}
      {found.length > 0 && (
        <section>
          <h4 className="mb-2 font-medium">What JAY looked at</h4>
          <ul className="divide-y divide-line border-y border-line">
            {found.map(({ name, about, licence, weekly, refused }) => (
              <li key={name} className="py-2.5">
                <p className="wrap-anywhere">
                  {name} <span className="text-sm text-mute">{licence}{weekly > 0 && `, ${weekly.toLocaleString('en-GB')} downloads a week`}</span>
                </p>
                <p className="text-sm text-mute">{refused ? `Not used: ${refused.toLowerCase().replace(/\.$/, '').replace('jay', 'JAY')}.` : about}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

const REVIEW = [{ id: 'try', label: 'Try it' }, { id: 'code', label: 'Code' }, { id: 'tests', label: 'Tests' }, { id: 'packages', label: 'Packages' }] as const

function Outcome({ invention }: { invention: Invention }): React.JSX.Element {
  const { id, state, problem, draft, existing, request, skill } = invention
  const said = useSkills((store) => store.problem)
  const target = useSkills((store) => store.skills.find((entry) => entry.id === skill))
  const isReady = state === 'ready' && draft !== null
  const [tab, setTab] = useState<(typeof REVIEW)[number]['id']>(isReady ? 'try' : draft?.results.length ? 'tests' : 'code')
  const { install, discard, start, show, invent } = useSkills.getState()
  const model = useSystem((entry) => entry.provider?.activeModel)
  const before = target && versionOf(target)
  return (
    <div className="space-y-5">
      {state === 'known' && existing && (
        <div className="max-w-prose space-y-3">
          <p>{existing.skill ? `JAY has a skill for this already: ${existing.name}.` : `JAY can do this already. ${existing.how}`}</p>
          <div className="flex flex-wrap gap-2">
            {existing.skill && <Button primary onClick={() => show({ tab: 'library', open: existing.skill })}>Open it</Button>}
            {model && <Button onClick={() => void invent({ request, skill, model, council: null, packages: true, anyway: true })}>Make a new one anyway</Button>}
          </div>
        </div>
      )}
      {state === 'stopped' && <p className="text-mute">{problem ?? 'Stopped.'}</p>}
      {state === 'failed' && <p role="alert" className="max-w-prose whitespace-pre-line text-amber select-text">{problem}</p>}
      {draft && isReady && (
        <div>
          <h3 className="font-wide text-xl font-semibold">{draft.card.title}</h3>
          <p className="mt-1 mb-4 max-w-prose text-mute">{draft.card.about}</p>
          <Permissions card={draft.card} />
        </div>
      )}
      {said && <p role="alert" className="text-amber">{said}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {isReady && <Button primary onClick={() => void install(id)}>{skill ? 'Install this version' : 'Install'}</Button>}
        {state !== 'known' && <Button onClick={() => start(request, skill ? { skill } : {})}>{isReady ? 'Say it differently' : 'Try again'}</Button>}
        <ConfirmButton label="Discard" target="this draft" onConfirm={() => void discard(id)} />
      </div>
      {draft && (
        <div>
          <div className="mb-4">
            <SubTabs label="Draft" tabs={REVIEW.filter((entry) => isReady || entry.id !== 'try')} value={tab} onChange={setTab} />
          </div>
          {tab === 'try' && isReady && (
            <>
              <p className="mb-4 max-w-prose text-sm text-mute">Nothing is installed yet. This runs the draft once in the sandbox, with what you type here.</p>
              <RunForm card={draft.card} what={{ invention: id }} values={Object.fromEntries(draft.card.inputs.flatMap(({ name, type, example }) => (example !== undefined && type !== 'file' && type !== 'yesno' ? [[name, example]] : [])))} label="Try it" />
            </>
          )}
          {tab === 'code' && <CodeView card={draft.card} source={draft.source} tests={draft.tests} from={{ invention: id }} before={before} busy={false} />}
          {tab === 'tests' && <TestList results={draft.results} />}
          {tab === 'packages' && <FoundPackages invention={invention} />}
        </div>
      )}
    </div>
  )
}

const OUTCOME: Record<Invention['state'], string> = { working: 'At work', ready: 'Ready to install', failed: 'Didn’t work', stopped: 'Stopped', known: 'Known already' }

function Earlier({ inventions }: { inventions: Invention[] }): React.JSX.Element | null {
  if (inventions.length === 0) return null
  return (
    <section className="mt-10">
      <h3 className="mb-2 font-medium">On the workbench</h3>
      <ul className="divide-y divide-line border-y border-line">
        {inventions.map(({ id, request, state, at, draft }) => (
          <li key={id}>
            <button type="button" onClick={() => useSkills.getState().show({ shown: id })} className="flex w-full items-baseline gap-4 py-2.5 text-left transition hover:text-cyan">
              <span className="min-w-0 flex-1 truncate">{draft?.card.title ?? request}</span>
              <span className={`shrink-0 text-sm ${state === 'ready' ? 'text-cyan' : 'text-mute'}`}>{OUTCOME[state]}</span>
              <span className="shrink-0 text-sm text-mute">{formatWhen(at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Workspace(): React.JSX.Element {
  const inventions = useSkills((state) => state.inventions)
  const shown = useSkills((state) => state.shown)
  const wish = useSkills((state) => state.wish)
  const invention = inventions.find(({ id }) => id === shown)
  if (!invention) {
    return (
      <>
        <WishForm key={`${wish.skill} ${wish.request}`} />
        <Earlier inventions={inventions} />
      </>
    )
  }
  const { id, request, state, draft } = invention
  return (
    <div className="@container">
      <button type="button" onClick={() => useSkills.getState().show({ shown: null, wish: { request: '', skill: null } })} className="mb-4 text-sm text-mute transition hover:text-cyan">
        ← New wish
      </button>
      <p className="mb-5 max-w-prose text-lg leading-snug wrap-anywhere">{request}</p>
      <div className="grid gap-x-10 gap-y-8 @3xl:grid-cols-[17rem_minmax(0,1fr)]">
        <div className={`space-y-5 ${state === 'working' ? '' : 'order-last @3xl:order-first'}`}>
          <Progress invention={invention} />
          {draft && <p className="text-sm text-mute">Written by {draft.by === 'You' ? 'you' : modelLabel(draft.by)}</p>}
          {state === 'working' && <Button onClick={useSkills.getState().stop}>Stop</Button>}
        </div>
        <div className="min-w-0">
          {state === 'working' ? (
            <div className="space-y-6">
              <LiveText />
              {draft?.source && <CodeView card={draft.card} source={draft.source} tests={draft.tests} from={{ invention: id }} busy />}
            </div>
          ) : (
            <Outcome key={`${id} ${state}`} invention={invention} />
          )}
        </div>
      </div>
    </div>
  )
}
