import { useState } from 'react'
import { START_CHECK_IDS, START_CHECKS, type Machine, type StartCheck } from '@shared/forge'
import { Button } from '@/components/Button'
import { Switch } from '@/components/Switch'
import { useForge } from '@/stores/forge'
import { STATE_NAMES } from './words'

interface Props {
  machine: Machine
  /** Why it can't start, when there is a reason. */
  blocked?: boolean
  /** One of the two: a prepared file, or a program on a robot. */
  job?: string
  program?: string
}

/** The last stop before a machine moves. For a real one this only leads to the question in the system's own dialog. */
export function StartPanel({ machine, blocked = false, job, program }: Props): React.JSX.Element {
  const [checks, setChecks] = useState<StartCheck[]>([])
  const state = useForge(({ statuses }) => statuses.find(({ id }) => id === machine.id)?.state ?? 'offline')
  const busy = useForge((state) => state.busy)
  const { run, show } = useForge.getState()
  const simulated = machine.link === 'simulated'
  const ready = state === 'idle' && !blocked && busy === null

  const start = async (): Promise<void> => {
    const request = { machine: machine.id, checks: simulated ? [] : checks, ...(job ? { job } : {}), ...(program ? { program } : {}) }
    const started = await run(simulated ? 'Starting' : 'Waiting for your answer in the dialog', window.jay.forge.start(request))
    // The next start has to be thought about again.
    setChecks([])
    if (started) show({ tab: 'machines', machine: machine.id, job: null })
  }

  return (
    <section aria-label="Start" className="rounded-xl border border-line bg-hull p-4">
      {!simulated && (
        <div className="mb-4 space-y-2.5">
          <h4 className="font-medium">Before it starts</h4>
          {START_CHECK_IDS.map((check) => (
            <Switch
              key={check}
              label={START_CHECKS[check]}
              checked={checks.includes(check)}
              onChange={(on) => setChecks(on ? [...checks, check] : checks.filter((entry) => entry !== check))}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button primary disabled={!ready || (!simulated && checks.length < START_CHECK_IDS.length)} onClick={() => void start()}>
          {simulated ? 'Start simulation' : 'Start machine…'}
        </Button>
        <p className="min-w-40 flex-1 text-sm text-mute">
          {blocked
            ? 'This can’t start, see above.'
            : state !== 'idle'
              ? `${machine.name}: ${STATE_NAMES[state].toLowerCase()}`
              : simulated
                ? 'Nothing real moves.'
                : 'Your computer asks you once more. Nothing moves before you say yes there.'}
        </p>
      </div>
    </section>
  )
}
