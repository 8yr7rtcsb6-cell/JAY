import { useEffect, useState } from 'react'
import { PERMISSIONS, type Activity, type ComputerState, type Outcome } from '@shared/computer'
import { ConfirmButton } from '@/components/Button'

const OUTCOMES: Record<Outcome, string> = { started: 'Started, then JAY closed', done: 'Done', failed: 'Didn’t work', declined: 'You said no', blocked: 'Not allowed' }
const STEP = 60
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

/** `state` changes with everything JAY does, so the list keeps up. */
export function ActivityList({ state, onProblem }: { state: ComputerState; onProblem: (problem: string | null) => void }): React.JSX.Element {
  const [entries, setEntries] = useState<Activity[] | null>(null)
  const [shown, setShown] = useState(STEP)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let current = true
    void window.jay.computer.activity().then((list) => current && setEntries(list))
    return () => {
      current = false
    }
  }, [state, version])
  const run = async (work: ReturnType<typeof window.jay.computer.clearActivity>): Promise<void> => {
    const reply = await work
    onProblem(reply.ok ? null : reply.message)
    setVersion((count) => count + 1)
  }
  if (!entries) return <p className="text-mute">Loading…</p>
  const days = Map.groupBy(entries.slice(0, shown), ({ at }) => day(at))
  return (
    <>
      <div className="mb-4 flex items-start justify-between gap-4">
        <p className="max-w-prose text-sm text-mute">JAY writes down what it is about to do before it does it. If that fails, it doesn’t act. This list stays on this computer, for 180 days at most.</p>
        {entries.length > 0 && <ConfirmButton label="Clear" target="the activity log" onConfirm={() => void run(window.jay.computer.clearActivity())} />}
      </div>
      {entries.length === 0 && <p className="text-mute">Nothing yet.</p>}
      {[...days].map(([name, list]) => (
        <section key={name} className="mb-6">
          <h3 className="mb-1 font-medium">{name}</h3>
          <ul className="divide-y divide-line border-y border-line">
            {list.map(({ id, at, text, outcome, by, note, permission, undo }) => (
              <li key={id} className="flex gap-4 py-2">
                <time dateTime={new Date(at).toISOString()} className="w-17 shrink-0 whitespace-nowrap text-sm leading-6 text-mute tabular-nums">
                  {new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                </time>
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere">{text}</p>
                  <p className="text-sm text-mute">
                    <span className={outcome === 'failed' || outcome === 'blocked' ? 'text-amber' : outcome === 'done' ? 'text-ink/80' : ''}>{OUTCOMES[outcome]}</span>
                    {note && `. ${note.replace(/\.$/, '')}`}. By {by.charAt(0).toLowerCase() + by.slice(1)}{permission && `, under “${PERMISSIONS[permission].label}”`}.
                  </p>
                </div>
                {undo && (
                  <button type="button" aria-label={`Undo: ${text}`} onClick={() => void run(window.jay.computer.undo(id))} className="h-fit shrink-0 rounded-lg px-3 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink">
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {entries.length > shown && (
        <button type="button" onClick={() => setShown(shown + STEP)} className="text-sm text-mute hover:text-cyan">Show more</button>
      )}
    </>
  )
}
