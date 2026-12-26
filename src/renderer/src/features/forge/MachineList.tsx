import { useState } from 'react'
import { LINK_INFO, MACHINE_KINDS, type Machine, type MachineKind } from '@shared/forge'
import { Button } from '@/components/Button'
import { formatDuration } from '@/lib/time'
import { useForge } from '@/stores/forge'
import { MachineForm } from './MachineForm'
import { KIND_NAMES, newMachine, STATE_NAMES } from './words'

function MachineCard({ machine }: { machine: Machine }): React.JSX.Element {
  const status = useForge(({ statuses }) => statuses.find(({ id }) => id === machine.id))
  const show = useForge((state) => state.show)
  const { state = 'offline', work = null, message = '' } = status ?? {}
  const bad = state === 'fault' || state === 'attention'
  return (
    <li>
      <button
        type="button"
        onClick={() => show({ machine: machine.id })}
        className="flex h-full w-full flex-col rounded-xl border border-line bg-hull p-4 text-left transition hover:border-cyan/60 active:scale-99"
      >
        <span className="flex w-full items-baseline justify-between gap-3">
          <span className="truncate text-lg font-medium">{machine.name}</span>
          <span className={`shrink-0 text-sm ${bad ? 'text-amber' : state === 'running' ? 'text-cyan' : 'text-mute'}`}>{status ? STATE_NAMES[state] : 'Looking'}</span>
        </span>
        <span className="text-sm text-mute">
          {KIND_NAMES[machine.kind]}, {machine.link === 'simulated' ? 'simulated' : LINK_INFO[machine.link].name}
        </span>
        <span className="mt-1.5 block min-h-7 w-full text-sm text-mute">
          {work ? (
            <>
              <span className="flex justify-between gap-3 tabular-nums">
                <span className="truncate">{work.name}</span>
                {work.left !== null && <span className="shrink-0">{formatDuration(work.left)} left</span>}
              </span>
              <span className="mt-2 block h-1 overflow-hidden rounded-full bg-raised">
                <span className="block h-full bg-cyan transition-[width]" style={{ width: `${(work.progress ?? 0) * 100}%` }} />
              </span>
            </>
          ) : (
            message
          )}
        </span>
      </button>
    </li>
  )
}

export function MachineList(): React.JSX.Element {
  const machines = useForge((state) => state.data?.machines ?? [])
  const busy = useForge((state) => state.busy)
  const run = useForge((state) => state.run)
  const [adding, setAdding] = useState(false)

  const simulate = (kind: MachineKind): void => {
    const count = machines.filter((machine) => machine.kind === kind && machine.link === 'simulated').length
    const name = `Simulated ${KIND_NAMES[kind].replace(/^R/, 'r').replace(/^L/, 'l')}${count > 0 ? ` ${count + 1}` : ''}`
    void run('Adding', window.jay.forge.add(newMachine(kind, 'simulated', name)))
  }

  if (adding) return <MachineForm machine={null} onDone={() => setAdding(false)} />
  return (
    <div className="space-y-8">
      {machines.length > 0 && (
        <ul aria-label="Machines" className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
          {machines.map((machine) => (
            <MachineCard key={machine.id} machine={machine} />
          ))}
        </ul>
      )}
      <section aria-label="Simulated machines" className="max-w-2xl">
        <h3 className="font-wide text-lg font-semibold">{machines.length === 0 ? 'Start with a simulated machine' : 'Add another one'}</h3>
        <p className="mt-1 text-mute">Simulated machines run inside JAY and move nothing, so you can try everything out safely.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {MACHINE_KINDS.map((kind) => (
            <Button key={kind} disabled={busy !== null} onClick={() => simulate(kind)}>
              {KIND_NAMES[kind]}
            </Button>
          ))}
        </div>
      </section>
      <section aria-label="Real machines" className="max-w-2xl">
        <h3 className="font-wide text-lg font-semibold">Connect a real machine</h3>
        <p className="mt-1 text-mute">
          Works with OctoPrint, PrusaLink, Klipper, Duet boards and Universal Robots on your own network. A real machine starts only after you say yes in a dialog, every
          time.
        </p>
        <Button className="mt-3" onClick={() => setAdding(true)}>
          Add real machine
        </Button>
      </section>
    </div>
  )
}
