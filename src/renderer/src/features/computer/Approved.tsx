import { useState } from 'react'
import type { ComputerChange, ComputerState, InstalledApp } from '@shared/computer'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { Switch } from '@/components/Switch'

interface Props {
  state: ComputerState
  change: (change: ComputerChange) => void
  onProblem: (problem: string | null) => void
}

function Heading({ title, hint, children }: { title: string; hint: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <header className="mb-3 flex items-start justify-between gap-4">
      <div>
        <h3 className="text-lg font-medium">{title}</h3>
        <p className="max-w-prose text-sm text-mute">{hint}</p>
      </div>
      {children}
    </header>
  )
}
const LIST = 'divide-y divide-line border-y border-line'

export function FolderList({ state: { folders }, change, onProblem }: Props): React.JSX.Element {
  const add = async (): Promise<void> => {
    const reply = await window.jay.computer.addFolder(false)
    onProblem(reply.ok ? null : reply.message)
  }
  return (
    <section>
      <Heading title="Folders" hint="JAY finds and reads files only in here. It leaves out hidden files, and files that look like keys or passwords.">
        <Button className="shrink-0" onClick={() => void add()}>Add a folder</Button>
      </Heading>
      {folders.length === 0 ? (
        <p className="text-mute">None yet, so JAY can’t find any files.</p>
      ) : (
        <ul className={LIST}>
          {folders.map(({ id, name, path, change: mayChange, missing }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2">
              <div className="min-w-0 flex-1 basis-48">
                <p>{name}</p>
                <p className={`text-sm wrap-anywhere ${missing ? 'text-amber' : 'text-mute'}`}>{missing ? 'This folder isn’t there now.' : path}</p>
              </div>
              <Switch label="JAY may make changes" checked={mayChange} onChange={(value) => change({ type: 'folder', id, change: value })} />
              <IconButton icon="close" label={`Remove ${name} from the list`} onClick={() => change({ type: 'remove-folder', id })} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function AppList({ state: { apps }, change, onProblem }: Props): React.JSX.Element {
  const [installed, setInstalled] = useState<InstalledApp[] | null>(null)
  const [query, setQuery] = useState('')
  const open = async (): Promise<void> => {
    if (installed) return setInstalled(null)
    const reply = await window.jay.computer.apps()
    onProblem(reply.ok ? null : reply.message)
    if (reply.ok) setInstalled(reply.value)
  }
  const shown = installed?.filter(({ id, name }) => !apps.some((entry) => entry.id === id) && name.toLowerCase().includes(query.trim().toLowerCase())) ?? []
  return (
    <section>
      <Heading title="Applications" hint="JAY can start these. Terminals and other programs that carry out commands are never on offer.">
        <Button className="shrink-0" aria-expanded={installed !== null} onClick={() => void open()}>{installed ? 'Close the list' : 'Add an application'}</Button>
      </Heading>
      {installed && (
        <div className="mb-4 animate-enter rounded-xl border border-line bg-hull p-3">
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search applications" className="field" autoFocus />
          <ul aria-label="Installed applications" className="mt-2 max-h-56 overflow-y-auto">
            {shown.map(({ id, name }) => (
              <li key={id}>
                <button type="button" onClick={() => change({ type: 'approve-app', id })} className="flex w-full justify-between gap-4 rounded-lg px-3 py-1.5 text-left transition hover:bg-raised">
                  {name} <span className="text-sm text-mute">Approve</span>
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="px-3 pb-1 text-sm text-mute">{query ? 'No application with that name.' : 'JAY found no other applications.'}</p>}
        </div>
      )}
      {apps.length === 0 ? (
        <p className="text-mute">None yet. You can also say “open Firefox”, and JAY asks.</p>
      ) : (
        <ul className={LIST}>
          {apps.map(({ id, name }) => (
            <li key={id} className="flex items-center justify-between gap-3 py-1">
              {name}
              <IconButton icon="close" label={`Remove ${name} from the list`} onClick={() => change({ type: 'remove-app', id })} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function SiteList({ state: { sites, permissions }, change }: Props): React.JSX.Element {
  const [site, setSite] = useState('')
  return (
    <section>
      <Heading
        title="Websites"
        hint={permissions.websites === 'allow' ? 'JAY opens these without asking, and asks for all others.' : 'With “Open websites” set to “Without asking”, JAY opens these straight away. Now it asks every time.'}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!site.trim()) return
          change({ type: 'add-site', site })
          setSite('')
        }}
        className="mb-3 flex gap-2"
      >
        <input value={site} onChange={(event) => setSite(event.target.value)} placeholder="example.org" aria-label="Website to approve" className="field" />
        <Button type="submit" className="shrink-0" disabled={!site.trim()}>Add</Button>
      </form>
      {sites.length > 0 && (
        <ul className={LIST}>
          {sites.map((entry) => (
            <li key={entry} className="flex items-center justify-between gap-3 py-1">
              {entry}
              <IconButton icon="close" label={`Remove ${entry} from the list`} onClick={() => change({ type: 'remove-site', site: entry })} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
