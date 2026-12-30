import { useEffect } from 'react'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { formatWhen } from '@/lib/time'
import { useSystem } from '@/stores/system'
import { useUpdate } from '@/stores/update'

const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`

/** What JAY knows about newer versions of itself. */
export function Updates(): React.JSX.Element | null {
  const view = useUpdate((state) => state.view)
  const { autoUpdate, localOnly } = useSystem((state) => state.settings)
  const update = useSystem((state) => state.updateSettings)
  const { load, look, install } = useUpdate.getState()
  useEffect(() => void load(), [load])
  if (!view) return null
  const { unable, phase, latest, notes, got, size, lookedAt, problem, page } = view
  const isBusy = phase === 'looking' || phase === 'fetching'
  return (
    <section aria-label="Updates" className="space-y-3">
      <h4 className="font-medium">Updates</h4>
      {unable !== null ? <p className="text-mute">{unable}</p> : (
        <>
          <p role="status">
            {phase === 'looking' ? 'Looking for a newer version…'
              : phase === 'fetching' ? `Getting version ${latest}: ${megabytes(got)} of ${megabytes(size)}`
              : phase === 'ready' ? `Version ${latest} is ready. JAY checked its signature and every file.`
              : phase === 'installer' ? `Version ${latest} is out. It changes parts of JAY that only the installer can bring, so install it over this one. Your work stays.`
              : lookedAt === null ? 'JAY hasn’t looked yet.' : `You have the newest version. JAY looked ${formatWhen(lookedAt)}.`}
          </p>
          {problem !== null && <p role="alert" className="text-amber">{problem}</p>}
          {latest !== null && notes !== '' && (
            <ul className="space-y-1.5 border-l-2 border-line pl-4 text-mute select-text">
              {notes.split('\n').filter(Boolean).map((line) => <li key={line}>{line.replace(/^- /, '')}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {phase === 'ready' && <Button primary onClick={() => void install()}>Restart and update</Button>}
            {phase === 'installer' && page !== null && <a href={page} target="_blank" rel="noreferrer" className="rounded-lg bg-cyan px-3.5 py-2 font-medium text-abyss transition hover:bg-ink">Get the installer</a>}
            {phase !== 'ready' && <Button disabled={isBusy || localOnly} onClick={() => void look()}>Look now</Button>}
          </div>
          <Switch
            label="Get new versions by itself"
            hint={localOnly ? 'Local-only mode is on, so JAY doesn’t look.' : 'JAY asks GitHub twice a day, and fetches only what changed. Nothing is installed until you say so.'}
            checked={autoUpdate}
            onChange={(next) => void update({ autoUpdate: next })}
          />
        </>
      )}
    </section>
  )
}
