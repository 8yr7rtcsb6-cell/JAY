import { LINK_INFO } from '@shared/forge'
import { Button, ConfirmButton } from '@/components/Button'
import { KIND_NAMES, STATE_NAMES } from '@/features/forge/words'
import { usePolling } from '@/lib/usePolling'
import { useForge } from '@/stores/forge'
import { useUi } from '@/stores/ui'
import { Group } from './fields'

const POLL_MS = 3000

/** The machines from Forge at a glance. Everything that moves one stays in Forge. */
export function MachineSettings(): React.JSX.Element {
  const { data, statuses, busy, notice, run, show, watch } = useForge()
  usePolling(watch, POLL_MS)
  const machines = data?.machines ?? []
  const open = (machine: string | null): void => {
    show({ tab: 'machines', machine, job: null })
    useUi.getState().go('forge')
  }
  return (
    <Group>
      {data && machines.length === 0 && <p className="text-mute">None yet. Forge has simulated machines to start with, and connects real ones on your own network.</p>}
      {machines.length > 0 && (
        <ul aria-label="Machines" className="divide-y divide-line border-y border-line">
          {machines.map(({ id, name, kind, link }) => {
            const status = statuses.find((entry) => entry.id === id)
            const bad = status?.state === 'fault' || status?.state === 'attention'
            return (
              <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5">
                <span className="min-w-40 flex-1">
                  {name}{' '}
                  <span className={`text-sm ${bad ? 'text-amber' : status?.state === 'running' ? 'text-cyan' : 'text-mute'}`}>{status ? STATE_NAMES[status.state] : 'Looking'}</span>
                  <span className="block text-sm text-mute">
                    {KIND_NAMES[kind]}, {link === 'simulated' ? 'simulated' : LINK_INFO[link].name}
                  </span>
                </span>
                <ConfirmButton label="Remove" target={name} onConfirm={() => void run('Removing', window.jay.forge.remove(id))} />
                <Button aria-label={`Open ${name} in Forge`} className="px-3! py-1.5! text-sm" onClick={() => open(id)}>
                  Open
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {notice && !busy && (
        <p role="status" className={notice.good ? 'text-mute' : 'text-amber'}>
          {notice.text}
        </p>
      )}
      <Button onClick={() => open(null)}>{machines.length === 0 ? 'Add a machine in Forge' : 'Add another in Forge'}</Button>
      <p className="text-sm text-mute">
        Machines are reached on your own network only, also in local-only mode, so you can always see and stop a running job. A real machine starts only after you say yes in a
        dialog. Removing one here doesn’t stop what it is doing.
      </p>
    </Group>
  )
}
