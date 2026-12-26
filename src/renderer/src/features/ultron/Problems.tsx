import { useState } from 'react'
import { MIN_MEMBERS } from '@shared/council'
import { isCloudModel } from '@shared/providers'
import { CRASHES, PROBLEM_KINDS, ULTRON_LIMITS, type Problem, type UltronState } from '@shared/ultron'
import { Button } from '@/components/Button'
import { ModelOptions } from '@/components/ModelOptions'
import { Switch } from '@/components/Switch'
import { currentSeating } from '@/lib/modes'
import { formatWhen } from '@/lib/time'
import { useFiling } from '@/stores/filing'
import { useSkills } from '@/stores/skills'
import { useSystem } from '@/stores/system'
import { atWork, REPORT_FOLDER, useUltron } from '@/stores/ultron'

const SURE = { known: 'The error says so itself.', likely: 'It usually means this.', unsure: 'This is only a guess.' } as const
const DESCRIBE = 'new'

/** Files or saves what is known, for the user's own notes or for somebody who can help. */
export function ReportActions({ id }: { id: string }): React.JSX.Element {
  const folders = useFiling((state) => state.folders)
  const [folder, setFolder] = useState('')
  const { save, file } = useUltron.getState()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={() => void save(id)}>Save the report</Button>
      <span className="flex items-center gap-1.5">
        <Button onClick={() => void file(id, folder || null)}>File it under Projects</Button>
        <select aria-label="Folder" value={folder} onChange={(event) => setFolder(event.target.value)} className="field w-auto! max-w-44 py-1.5!">
          <option value="">{REPORT_FOLDER}</option>
          {folders.filter(({ name }) => name !== REPORT_FOLDER).map(({ id: key, name }) => <option key={key} value={key}>{name}</option>)}
        </select>
      </span>
    </div>
  )
}

/** Hands a problem to a model. It may only look at the source, and what it writes waits for a yes. */
export function InvestigateForm({ problem, state }: { problem: Problem | null; state: UltronState }): React.JSX.Element {
  const settings = useSystem((entry) => entry.settings)
  const provider = useSystem((entry) => entry.provider)
  const [words, setWords] = useState('')
  const [picked, setPicked] = useState('')
  const [council, setCouncil] = useState(false)
  const known = [...(provider?.models ?? []), ...(provider?.cloud ?? [])]
  const model = known.includes(picked) ? picked : (provider?.activeModel ?? known[0] ?? '')
  const seating = currentSeating(settings, provider)
  const mayCouncil = seating.members.length >= MIN_MEMBERS && seating.chair !== null
  const busy = atWork(state.repairs) !== undefined
  if (!state.bench.ready) return <p className="max-w-prose text-mute">{state.bench.reason}</p>
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void useUltron.getState().investigate({ problem: problem?.id ?? null, words, model, council: council && mayCouncil && seating.chair ? { members: seating.members, chair: seating.chair } : null })
      }}
      className="max-w-2xl space-y-4"
    >
      <label className="block">
        <span className="mb-1 block text-sm text-mute">{problem ? 'Anything that helps, such as what you did just before' : 'What does JAY do wrong, and what should it do instead?'}</span>
        <textarea rows={problem ? 2 : 4} maxLength={ULTRON_LIMITS.words} value={words} onChange={(event) => setWords(event.target.value)} className="field resize-y" />
      </label>
      <div>
        <label htmlFor="ultron-model" className="mb-1 block text-sm text-mute">Model that investigates</label>
        <select id="ultron-model" value={model} onChange={(event) => setPicked(event.target.value)} className="field max-w-md">
          {known.length === 0 && <option value="">No model yet</option>}
          <ModelOptions />
        </select>
        <p className="mt-1.5 text-sm text-mute">
          {model && isCloudModel(model) ? `The error and the parts of JAY’s source it asks for go to this service, and you pay it for up to ${ULTRON_LIMITS.replies} replies. Your own work isn’t in there.` : 'Large models made for code do this much better than small everyday ones.'}
        </p>
      </div>
      {mayCouncil && <Switch label="Ask JAY Council first" hint={`${seating.members.length} seats discuss the cause before the repair is written. It takes longer.`} checked={council} onChange={setCouncil} />}
      <Button type="submit" primary disabled={busy || !model || (!problem && !words.trim())}>{busy ? 'ULTRON is busy with a repair' : 'Investigate'}</Button>
    </form>
  )
}

function Details({ problem, state }: { problem: Problem; state: UltronState }): React.JSX.Element {
  const { id, kind, message, count, first, last, frames, diagnosis, before, vital, skill, build, state: is } = problem
  const { mark, show } = useUltron.getState()
  const repairs = state.repairs.filter((repair) => repair.problem === id)
  return (
    <article className="space-y-7">
      <header>
        <p className="text-sm text-mute">{PROBLEM_KINDS[kind]}{skill && `: ${skill.title}`}, {count === 1 ? `once, ${formatWhen(last)}` : `${count} times since ${formatWhen(first)}, last ${formatWhen(last)}`}</p>
        <h3 className="mt-1 max-w-prose text-lg leading-snug wrap-anywhere select-text">{message}</h3>
      </header>
      <section>
        <h4 className="mb-1.5 font-medium">Likely cause</h4>
        <p className="max-w-prose">{diagnosis.cause} <span className="text-mute">{SURE[diagnosis.sure]}</span></p>
        <p className="mt-1.5 max-w-prose text-mute">{diagnosis.advice}</p>
      </section>
      {skill ? (
        <Button primary onClick={() => useSkills.getState().start(`Repair this skill. It failed with: ${message}`.slice(0, 1500), { skill: skill.id })}>Mend it with the Skill Inventor</Button>
      ) : is === 'open' && diagnosis.code ? (
        <section>
          <h4 className="mb-2.5 font-medium">Let JAY investigate</h4>
          <InvestigateForm problem={problem} state={state} />
        </section>
      ) : (
        is === 'open' && (
          <details>
            <summary className="cursor-pointer text-mute transition hover:text-ink">Changing JAY’s code wouldn’t help here, but you can let it investigate anyway</summary>
            <div className="mt-4"><InvestigateForm problem={problem} state={state} /></div>
          </details>
        )
      )}
      {repairs.length > 0 && (
        <section>
          <h4 className="mb-1.5 font-medium">Repairs so far</h4>
          <ul>
            {repairs.map((repair) => (
              <li key={repair.id}><button type="button" onClick={() => show({ tab: 'repairs', repair: repair.id })} className="text-cyan underline-offset-3 hover:underline">{repair.title}</button></li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-4">
        <h4 className="font-medium">What JAY collected</h4>
        {frames.length > 0 && (
          <ol aria-label="Where it happened" className="font-mono text-[0.85rem] leading-relaxed select-text">
            {frames.map(({ file, line, name }, index) => <li key={index} className={`wrap-anywhere ${index === 0 ? '' : 'text-mute'}`}>{file}:{line}{name && <span className="text-mute"> {name}</span>}</li>)}
          </ol>
        )}
        {before.length > 0 && <p className="max-w-prose text-sm text-mute">Just before: <span className="font-mono">{before.slice(-8).join(', ')}</span></p>}
        <p className="text-sm text-mute">{vital && `Memory ${Math.round(vital.memory)} MB, processor ${Math.round(vital.cpu)} %, longest wait ${Math.round(vital.lag)} ms. `}Build {build}.</p>
      </section>
      <div className="space-y-2 border-t border-line pt-5">
        <ReportActions id={id} />
        <div className="flex flex-wrap gap-2">
          {is !== 'fixed' && <Button onClick={() => void mark(id, 'fixed')}>Mark as fixed</Button>}
          {is === 'open' ? <Button onClick={() => void mark(id, 'ignored')}>Ignore it</Button> : <Button onClick={() => void mark(id, 'open')}>Open it again</Button>}
        </div>
      </div>
    </article>
  )
}

const STATE = { open: '', fixed: 'Fixed', ignored: 'Ignored' } as const

export function Problems({ state }: { state: UltronState }): React.JSX.Element {
  const picked = useUltron((entry) => entry.problem)
  const { show, forget } = useUltron.getState()
  const { problems } = state
  const problem = problems.find(({ id }) => id === picked)
  if (problem || picked === DESCRIBE) {
    return (
      <div>
        <button type="button" onClick={() => show({ problem: null })} className="mb-4 text-sm text-mute transition hover:text-cyan">← All problems</button>
        {problem ? <Details key={problem.id} problem={problem} state={state} /> : (
          <>
            <h3 className="mb-4 text-lg">Something is wrong that JAY didn’t notice</h3>
            <InvestigateForm problem={null} state={state} />
          </>
        )}
      </div>
    )
  }
  return (
    <div>
      {problems.length === 0 ? (
        <p className="mb-5 text-mute">Nothing went wrong so far. Errors, crashes and failed operations show up here by themselves.</p>
      ) : (
        <ul className="mb-5 divide-y divide-line border-y border-line">
          {problems.map(({ id, kind, message, count, last, state: is, skill }) => (
            <li key={id}>
              <button type="button" onClick={() => show({ problem: id })} className={`group flex w-full items-baseline gap-4 py-2.5 text-left ${is === 'open' ? '' : 'text-mute'}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate transition group-hover:text-cyan">{message}</span>
                  <span className={`block text-sm ${is === 'open' && CRASHES.includes(kind) ? 'text-amber' : 'text-mute'}`}>{PROBLEM_KINDS[kind]}{skill && `: ${skill.title}`}</span>
                </span>
                <span className="shrink-0 text-sm text-mute">{STATE[is]}</span>
                <span className="shrink-0 text-sm text-mute tabular-nums">{count > 1 && `${count} times, `}{formatWhen(last)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => show({ problem: DESCRIBE })}>Describe a problem</Button>
        {problems.some(({ state: is }) => is !== 'open') && <Button onClick={() => void forget()}>Clear fixed and ignored ones</Button>}
      </div>
    </div>
  )
}
