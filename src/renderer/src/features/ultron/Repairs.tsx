import { useEffect, useRef, useState } from 'react'
import { modelLabel } from '@shared/providers'
import { AT_WORK, REPAIR_STAGES, REPAIR_STATES, ULTRON_LIMITS, type Repair, type UltronState } from '@shared/ultron'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { SubTabs } from '@/components/SubTabs'
import { Changes, Code } from '@/features/skills/CodeView'
import { formatWhen } from '@/lib/time'
import { useUltron } from '@/stores/ultron'
import { ReportActions } from './Problems'

const TONE = { waiting: 'text-mute', running: 'text-ink', done: 'text-ink', skipped: 'text-mute', failed: 'text-amber' } as const
const RISK = { low: 'Low risk, says the model', medium: 'Some risk, says the model', high: 'High risk, says the model' } as const
const isBad = ({ state, trouble }: Repair): boolean => state === 'failed' || state === 'undone' || (state === 'working' && trouble !== '')

function Progress({ repair }: { repair: Repair }): React.JSX.Element {
  return (
    <ol aria-label="Progress" className="space-y-2.5">
      {REPAIR_STAGES.map(({ id, label }) => {
        const { state, detail } = repair.stages[id]
        return (
          <li key={id} aria-current={state === 'running' ? 'step' : undefined} className={`flex gap-3 ${TONE[state]}`}>
            <span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center ${state === 'done' ? 'text-cyan' : ''}`}>
              {state === 'done' ? <Icon name="check" /> : state === 'failed' ? <Icon name="close" /> : <span className={`size-2 rounded-full ${state === 'running' ? 'animate-pulse bg-cyan ring-4 ring-cyan/20' : 'border border-mute/60'}`} />}
            </span>
            <span className="min-w-0">
              {label}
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
function LiveText(): React.JSX.Element {
  const text = useUltron((state) => state.text)
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [text])
  return (
    <div>
      <p className="mb-2 text-sm text-mute">What the model is writing</p>
      <pre ref={box} tabIndex={0} aria-label="What the model is writing" className="h-72 overflow-auto rounded-xl border border-line bg-hull p-4 font-mono text-[0.85rem] leading-relaxed whitespace-pre-wrap text-ink/85 select-text">{text || <span className="animate-pulse text-mute">Thinking…</span>}</pre>
    </div>
  )
}

/** The only places where a repair goes on, and each asks again in a dialog of the operating system. */
function Approval({ repair }: { repair: Repair }): React.JSX.Element | null {
  const { id, state, problem, words, hasBackup } = repair
  const { act, show, stop } = useUltron.getState()
  const again = <Button onClick={() => show(problem ? { tab: 'problems', problem } : { tab: 'problems', problem: 'new' })}>Investigate again</Button>
  if (AT_WORK.includes(state)) return state === 'installing' ? null : <Button onClick={stop}>Stop</Button>
  switch (state) {
    case 'proposed':
      return (
        <div className="space-y-3">
          <p className="max-w-prose text-mute">A model wrote this, so read it first. Testing happens in a copy, and your JAY stays as it is.</p>
          <div className="flex flex-wrap gap-2">
            <Button primary onClick={() => void act('test', id)}>Approve the test</Button>
            <Button onClick={() => void act('decline', id)}>Decline</Button>
          </div>
        </div>
      )
    case 'tested':
      return (
        <div className="space-y-3">
          <p className="max-w-prose text-mute">Installing it changes JAY’s own code. JAY saves everything as it is, restarts, and watches the new version for {ULTRON_LIMITS.watchSeconds / 60} minutes.</p>
          <div className="flex flex-wrap gap-2">
            <Button primary onClick={() => void act('install', id)}>Install and restart</Button>
            <Button onClick={() => void act('decline', id)}>Decline</Button>
          </div>
        </div>
      )
    case 'watching':
    case 'working':
      return hasBackup ? <Button onClick={() => void act('undo', id)}>Undo this repair</Button> : null
    default:
      return problem || words ? again : null
  }
}

const TABS = [{ id: 'changes', label: 'Changes' }, { id: 'test', label: 'New test' }, { id: 'results', label: 'Test results' }, { id: 'log', label: 'Log' }] as const
type Tab = (typeof TABS)[number]['id']

function Results({ repair: { tests, proven, test } }: { repair: Repair }): React.JSX.Element {
  if (!tests) return <p className="text-mute">Not tested yet.</p>
  const { total, passed, broken, already } = tests
  return (
    <div className="space-y-4">
      <dl className="flex flex-wrap gap-x-10 gap-y-3">
        <div><dt className="text-sm text-mute">Passed</dt><dd className="text-xl font-medium tabular-nums">{passed} of {total}</dd></div>
        <div><dt className="text-sm text-mute">Broke with the repair</dt><dd className={`text-xl font-medium tabular-nums ${broken.length > 0 ? 'text-amber' : ''}`}>{broken.length}</dd></div>
        <div><dt className="text-sm text-mute">Not testable here</dt><dd className="text-xl font-medium tabular-nums">{already}</dd></div>
      </dl>
      <p className="max-w-prose text-mute">
        {proven ? 'The new test failed before the repair and passes with it, so the fault it shows is gone.' : test ? 'The new test doesn’t show the fault before the repair, so it proves little.' : 'There is no test that shows the fault, so only time tells whether it is gone.'}
        {already > 0 && ' Tests that need links, other programs or the network can’t run in the copy. They were like that before the repair too.'}
      </p>
      {broken.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {broken.map(({ name, error }) => (
            <li key={name} className="py-2.5">
              <p className="wrap-anywhere text-amber">{name}</p>
              <pre className="mt-1 max-h-40 overflow-auto font-mono text-[0.8rem] whitespace-pre-wrap text-mute select-text">{error}</pre>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Details({ repair, state }: { repair: Repair; state: UltronState }): React.JSX.Element {
  const { id, title, at, model, council, state: is, cause, explanation, risk, edits, test, trouble, looked, checkpoint, attempt, log, tests } = repair
  const problem = state.problems.find((entry) => entry.id === repair.problem)
  const [tab, setTab] = useState<Tab>(tests && is !== 'proposed' ? 'results' : 'changes')
  const isWorking = AT_WORK.includes(is)
  return (
    <div className="@container">
      <header className="mb-6">
        <p className={`text-sm ${isBad(repair) ? 'text-amber' : 'text-cyan'}`}>{REPAIR_STATES[is]}</p>
        <h3 className="mt-0.5 max-w-prose text-lg leading-snug wrap-anywhere">{title}</h3>
        <p className="mt-1 text-sm text-mute">{formatWhen(at)}, by {modelLabel(model)}{council && ' with the council'}{attempt > 1 && `, try ${attempt} of ${ULTRON_LIMITS.attempts}`}</p>
        {problem && <button type="button" onClick={() => useUltron.getState().show({ tab: 'problems', problem: problem.id })} className="mt-1 max-w-full truncate text-sm text-cyan underline-offset-3 hover:underline">{problem.message}</button>}
      </header>
      <div className="grid gap-x-10 gap-y-8 @3xl:grid-cols-[17rem_minmax(0,1fr)]">
        <div className={isWorking ? '' : 'order-last @3xl:order-first'}><Progress repair={repair} /></div>
        <div className="min-w-0 space-y-6">
          {trouble && <p role="alert" className="max-w-prose whitespace-pre-line text-amber select-text">{trouble}</p>}
          {cause && (
            <section>
              <h4 className="mb-1 font-medium">Cause</h4>
              <p className="max-w-prose whitespace-pre-line select-text">{cause}</p>
            </section>
          )}
          {explanation && (
            <section>
              <h4 className="mb-1 font-medium">Repair</h4>
              <p className="max-w-prose whitespace-pre-line select-text">{explanation}</p>
              <p className="mt-1 text-sm text-mute">{RISK[risk]}</p>
            </section>
          )}
          <Approval repair={repair} />
          {is === 'investigating' && <LiveText />}
          {edits.length > 0 && (
            <section>
              <div className="mb-3"><SubTabs label="Repair" tabs={TABS.filter((entry) => entry.id !== 'test' || test)} value={tab} onChange={setTab} /></div>
              {tab === 'changes' && (
                <div className="space-y-4">
                  {edits.map(({ file, find, replace }, index) => (
                    <div key={index}>
                      <p className="mb-1.5 font-mono text-[0.85rem] wrap-anywhere text-mute">{file}</p>
                      <Changes before={find} after={replace} />
                    </div>
                  ))}
                </div>
              )}
              {tab === 'test' && test && <><p className="mb-1.5 font-mono text-[0.85rem] text-mute">{test.file}</p><Code code={test.code} label="New test" /></>}
              {tab === 'results' && <Results repair={repair} />}
              {tab === 'log' && <Log entries={log} />}
            </section>
          )}
          {edits.length === 0 && log.length > 0 && <Log entries={log} />}
          <div className="space-y-1 text-sm text-mute">
            {looked.length > 0 && <p className="wrap-anywhere">Read: {looked.join(', ')}</p>}
            {checkpoint && <p className="select-text">Everything as it was before is in the Git commit {checkpoint}, under refs/ultron. Your branch wasn’t touched.</p>}
          </div>
          {!isWorking && <ReportActions id={id} />}
        </div>
      </div>
    </div>
  )
}

function Log({ entries }: { entries: Repair['log'] }): React.JSX.Element {
  return (
    <ol aria-label="Log" className="space-y-1 text-sm">
      {entries.map(({ at, text }, index) => (
        <li key={index} className="flex gap-3"><span className="shrink-0 text-mute tabular-nums">{new Date(at).toLocaleTimeString()}</span><span className="min-w-0 wrap-anywhere">{text}</span></li>
      ))}
    </ol>
  )
}

export function Repairs({ state }: { state: UltronState }): React.JSX.Element {
  const picked = useUltron((entry) => entry.repair)
  const { show } = useUltron.getState()
  const { repairs } = state
  const repair = repairs.find(({ id }) => id === picked)
  if (repair) {
    return (
      <div>
        <button type="button" onClick={() => show({ repair: null })} className="mb-4 text-sm text-mute transition hover:text-cyan">← All repairs</button>
        <Details key={`${repair.id} ${AT_WORK.includes(repair.state)}`} repair={repair} state={state} />
      </div>
    )
  }
  if (repairs.length === 0) return <p className="max-w-prose text-mute">No repairs yet. Open a problem and let JAY investigate it. Everything it tries stays in this history.</p>
  return (
    <ul className="divide-y divide-line border-y border-line">
      {repairs.map((entry) => (
        <li key={entry.id}>
          <button type="button" onClick={() => show({ repair: entry.id })} className="group flex w-full items-baseline gap-4 py-2.5 text-left">
            <span className="min-w-0 flex-1 truncate transition group-hover:text-cyan">{entry.title}</span>
            <span className={`shrink-0 text-sm ${isBad(entry) ? 'text-amber' : ['proposed', 'tested', 'watching'].includes(entry.state) ? 'text-cyan' : 'text-mute'}`}>{REPAIR_STATES[entry.state]}</span>
            <span className="shrink-0 text-sm text-mute tabular-nums">{formatWhen(entry.at)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
