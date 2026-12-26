import { useState } from 'react'
import { PERMISSION_IDS, PERMISSIONS, type ComputerChange, type ComputerState, type Level, type PermissionId } from '@shared/computer'
import { Button } from '@/components/Button'
import { Page } from '@/components/Page'
import { useComputer } from '@/stores/computer'
import { ActivityList } from './ActivityList'
import { AppList, FolderList, SiteList } from './Approved'
import { ReminderList } from './ReminderList'

const TABS = [
  { id: 'permissions', label: 'Permissions' },
  { id: 'approved', label: 'Approved' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'activity', label: 'Activity' }
] as const
type Tab = (typeof TABS)[number]['id']
const LEVEL_NAMES: Record<Level, string> = { off: 'Off', ask: 'Ask first', allow: 'Without asking' }

function PermissionRow({ id, level, onChange }: { id: PermissionId; level: Level; onChange: (level: Level) => void }): React.JSX.Element {
  const { label, hint, levels } = PERMISSIONS[id]
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p>{label}</p>
        <p className="text-sm text-mute">{hint}</p>
      </div>
      <fieldset className="flex rounded-lg border border-line p-0.5">
        <legend className="sr-only">{label}</legend>
        {levels.map((entry) => (
          <label key={entry} className="cursor-pointer rounded-md px-3 py-1 text-sm whitespace-nowrap text-mute transition-colors hover:text-ink has-checked:bg-raised has-checked:text-cyan has-focus-visible:outline-2 has-focus-visible:outline-cyan">
            <input type="radio" name={id} checked={entry === level} onChange={() => onChange(entry)} className="sr-only" />
            {LEVEL_NAMES[entry]}
          </label>
        ))}
      </fieldset>
    </li>
  )
}

function Permissions({ state, change }: { state: ComputerState; change: (change: ComputerChange) => void }): React.JSX.Element {
  return (
    <>
      <ul className="divide-y divide-line border-y border-line">
        {PERMISSION_IDS.map((id) => (
          <PermissionRow key={id} id={id} level={state.permissions[id]} onChange={(level) => change({ type: 'permission', id, level })} />
        ))}
      </ul>
      <p className="mt-5 max-w-prose text-sm text-mute">
        This list is everything JAY can do here. It has no command line and can’t delete files, replace them, install software or type into other programs. AI models only suggest something from this list. JAY looks up what it
        means, checks it against these permissions and asks you. Your yes is a click, never something a model says.
      </p>
    </>
  )
}

export function ComputerView(): React.JSX.Element | null {
  const state = useComputer((entry) => entry.state)
  const [tab, setTab] = useState<Tab>('permissions')
  const [problem, setProblem] = useState<string | null>(null)
  if (!state) return null
  const change = (what: ComputerChange): void => void useComputer.getState().change(what).then(setProblem)
  const lists = { state, change, onProblem: setProblem }
  return (
    <Page
      title="Computer"
      description={state.paused ? 'Paused. JAY does nothing on this computer until you go on.' : 'What JAY may do on this computer, and what it did.'}
      action={
        <Button className="shrink-0" onClick={() => change({ type: 'pause', paused: !state.paused })}>
          {state.paused ? 'Go on' : 'Pause everything'}
        </Button>
      }
    >
      <div role="tablist" aria-label="Computer" className="-ml-3 mb-5 flex flex-wrap">
        {TABS.map(({ id, label }) => (
          <button key={id} type="button" role="tab" aria-selected={id === tab} onClick={() => { setTab(id); setProblem(null) }} className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-selected:bg-raised aria-selected:text-cyan">
            {label}
          </button>
        ))}
      </div>
      {problem && <p role="alert" className="mb-4 text-amber">{problem}</p>}
      {tab === 'permissions' && <Permissions state={state} change={change} />}
      {tab === 'approved' && (
        <div className="space-y-9">
          <FolderList {...lists} />
          <AppList {...lists} />
          <SiteList {...lists} />
        </div>
      )}
      {tab === 'reminders' && <ReminderList reminders={state.reminders} change={change} />}
      {tab === 'activity' && <ActivityList state={state} onProblem={setProblem} />}
    </Page>
  )
}
