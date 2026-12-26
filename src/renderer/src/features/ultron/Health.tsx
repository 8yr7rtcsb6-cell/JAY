import type { HealthCheck, UltronState } from '@shared/ultron'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { atWork, openProblems, useUltron } from '@/stores/ultron'
import { Trend } from './Trend'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const LEVEL = { good: 'Good', watch: 'Worth a look', bad: 'Problem', off: 'Off' } as const

function headline(checks: HealthCheck[]): { text: string; calm: boolean } {
  const bad = checks.filter(({ state }) => state === 'bad')
  if (bad.length > 0) return { text: `Needs attention: ${bad.map(({ label }) => label.toLowerCase()).join(', ')}`, calm: false }
  return checks.some(({ state }) => state === 'watch') ? { text: 'JAY works, with something to look at', calm: true } : { text: 'JAY is healthy', calm: true }
}

function Recovery({ state: { recovery, repairs } }: { state: UltronState }): React.JSX.Element {
  const { safe, good, earlier, restartsLeft, needsRestart } = recovery
  const { restore, restart } = useUltron.getState()
  const busy = atWork(repairs) !== undefined
  const watched = repairs.find(({ state }) => state === 'watching')
  return (
    <section>
      <h3 className="mb-2 font-medium">Recovery</h3>
      <div className="max-w-prose space-y-1.5 text-mute">
        {needsRestart && <p className="text-amber">An earlier version is back in place. Restart JAY to use it.</p>}
        {safe && <p className="text-amber">JAY failed to start several times and runs in safe mode. Restart to try normally again.</p>}
        {watched && <p>“{watched.title}” is new and being watched. If something breaks, JAY takes it back by itself.</p>}
        <p>{good ? `This version worked on ${when.format(good)}, and JAY keeps a copy of it.` : 'JAY keeps a copy of this version once it has worked for a while.'}</p>
        <p>{earlier ? `Another version that worked, from ${when.format(earlier)}, is ready to go back to.` : 'There is no other working version to go back to yet.'}</p>
        <p>After three failed starts JAY goes back by itself. It restarts itself at most three times in ten minutes, and {restartsLeft === 3 ? 'none of them are used' : `${restartsLeft} ${restartsLeft === 1 ? 'is' : 'are'} left`}.</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button primary={needsRestart || safe} disabled={busy} onClick={() => void restart()}>Restart JAY</Button>
        <Button disabled={busy || !earlier} onClick={() => void restore()}>Go back to the working version</Button>
      </div>
    </section>
  )
}

export function Health({ state }: { state: UltronState }): React.JSX.Element {
  const { checks, vitals, problems, bench } = state
  const { text, calm } = headline(checks)
  const open = openProblems(problems)
  return (
    <div className="@container space-y-8">
      <div>
        <p className={`font-wide text-xl font-semibold ${calm ? '' : 'text-amber'}`}>{text}</p>
        {open.length > 0 && (
          <button type="button" onClick={() => useUltron.getState().show({ tab: 'problems', problem: null })} className="mt-1 text-cyan underline-offset-3 hover:underline">
            {open.length === 1 ? 'Show the open problem' : `Show ${open.length} open problems`}
          </button>
        )}
      </div>
      <div className="grid gap-x-8 gap-y-6 @xl:grid-cols-3">
        <Trend name="Memory" vitals={vitals} pick={({ memory }) => memory} format={(value) => `${Math.round(value)} MB`} least={500} />
        <Trend name="Processor" vitals={vitals} pick={({ cpu }) => cpu} format={(value) => `${Math.round(value)} %`} least={50} />
        <Trend name="Longest wait" vitals={vitals} pick={({ lag }) => lag} format={(value) => `${Math.round(value)} ms`} least={100} />
      </div>
      <ul aria-label="Checks" className="divide-y divide-line border-y border-line">
        {checks.map(({ id, label, state: level, detail }) => (
          <li key={id} className="flex items-center gap-3 py-2">
            <span aria-hidden className={level === 'good' ? 'text-cyan' : level === 'off' ? 'text-mute' : 'text-amber'}>
              <Icon name={level === 'good' ? 'check' : level === 'off' ? 'minimize' : level === 'bad' ? 'close' : 'look'} />
            </span>
            <span className="w-32 shrink-0">{label}</span>
            <span className="min-w-0 flex-1 text-mute">{detail}</span>
            <span className={`shrink-0 text-sm ${level === 'watch' || level === 'bad' ? 'text-amber' : 'text-mute'}`}>{LEVEL[level]}</span>
          </li>
        ))}
      </ul>
      <Recovery state={state} />
      <section>
        <h3 className="mb-2 font-medium">Repairs of JAY’s code</h3>
        <p className="max-w-prose text-mute">{bench.ready ? 'JAY can repair its own code here. Every repair is tried in a copy first, and nothing changes without your yes.' : bench.reason}</p>
      </section>
    </div>
  )
}
