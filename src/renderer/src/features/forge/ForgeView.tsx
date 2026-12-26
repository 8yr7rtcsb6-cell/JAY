import { useEffect, useRef } from 'react'
import { Page } from '@/components/Page'
import { usePolling } from '@/lib/usePolling'
import { jobOf, machineOf, useForge, type ForgeTab } from '@/stores/forge'
import { ForgePanel } from './ForgePanel'
import { JobView } from './JobView'
import { MachineList } from './MachineList'
import { MachineView } from './MachineView'
import { PrepareView } from './PrepareView'

const POLL_MS = 1500

const TABS: Record<ForgeTab, string> = { machines: 'Machines', prepare: 'Prepare', export: 'Export' }

function Content(): React.JSX.Element {
  const tab = useForge((state) => state.tab)
  const open = useForge((state) => machineOf(state, state.machine))
  const job = useForge((state) => jobOf(state, state.job))
  const owner = useForge((state) => machineOf(state, job?.machine ?? null))
  if (tab === 'export') return <ForgePanel />
  if (job && owner) return <JobView key={job.id} job={job} machine={owner} />
  if (tab === 'prepare') return <PrepareView />
  return open ? <MachineView key={open.id} machine={open} /> : <MachineList />
}

/** Machines are asked how they are only while this is open. */
export function ForgeView(): React.JSX.Element {
  const { data, tab, machine, job, busy, notice } = useForge()
  const { show, watch } = useForge.getState()
  usePolling(watch, POLL_MS)
  const topRef = useRef<HTMLDivElement>(null)
  // Another page starts at its top, not where the last one was left.
  useEffect(() => void topRef.current?.scrollIntoView(), [tab, machine, job])

  return (
    <Page
      title="Forge"
      description="Turn a model into a file for a machine, look at it, and watch the machine work."
      action={
        <div role="group" aria-label="Forge pages" className="flex shrink-0 rounded-xl border border-line p-1">
          {(Object.keys(TABS) as ForgeTab[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => show(id === 'machines' ? { tab: id, machine: null, job: null } : { tab: id, job: null })}
              className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-pressed:bg-raised aria-pressed:text-cyan"
            >
              {TABS[id]}
            </button>
          ))}
        </div>
      }
    >
      <div ref={topRef} className="@container">
        {(busy ?? notice) && (
          <p role="status" className={`sticky top-0 z-10 mb-4 animate-enter rounded-xl border border-line bg-raised px-4 py-2.5 ${!busy && notice && !notice.good ? 'text-amber' : ''}`}>
            {busy ?? notice?.text}
          </p>
        )}
        {data && <Content />}
      </div>
    </Page>
  )
}
