import { useEffect, useState } from 'react'
import { Button } from '@/components/Button'
import { Page } from '@/components/Page'
import { openItem } from '@/lib/openItem'
import { refreshPictures } from '@/lib/pictures'
import { formatWhen } from '@/lib/time'
import { useCad } from '@/stores/cad'
import { useChat } from '@/stores/chat'
import { useFiling } from '@/stores/filing'
import { useProjects } from '@/stores/projects'
import { useUi } from '@/stores/ui'
import { startWorkDrag } from './dragWork'
import { FolderTabs } from './FolderTabs'
import { countLabel, KIND_LABEL, worksFrom, type Work } from './work'
import { WorkDetails } from './WorkDetails'
import { WorkPicture } from './WorkPicture'

const ORDERS = {
  edited: { label: 'Last edited first', compare: (a: Work, b: Work) => b.updatedAt - a.updatedAt },
  name: { label: 'By name', compare: (a: Work, b: Work) => a.name.localeCompare(b.name, undefined, { numeric: true }) }
}
type Order = keyof typeof ORDERS

function Card({ work, selected, isOpen, onSelect }: { work: Work; selected: boolean; isOpen: boolean; onSelect: () => void }): React.JSX.Element {
  const { kind, id, name, count, updatedAt } = work
  const picture = useFiling((state) => state.pictures[id]?.url)
  return (
    <li>
      <button
        type="button"
        draggable
        aria-pressed={selected}
        title="Double-click to open"
        onClick={onSelect}
        onDoubleClick={() => openItem({ kind, id })}
        onDragStart={(event) => startWorkDrag(event, id)}
        className="w-full overflow-hidden rounded-xl border border-line bg-hull text-left transition hover:-translate-y-0.5 hover:border-mute aria-pressed:border-cyan"
      >
        <WorkPicture kind={kind} url={count > 0 ? picture : null} className="w-full" />
        <span className="block border-t border-line px-3 py-2">
          <span className="block truncate font-medium">{name}</span>
          <span className="block truncate text-sm text-mute">
            {kind === 'designs' ? <span className="text-cyan">{KIND_LABEL[kind]}</span> : countLabel(kind, count)}, {isOpen ? 'open now' : formatWhen(updatedAt)}
          </span>
        </span>
      </button>
    </li>
  )
}

/** All 3D scenes and CAD designs, sorted into folders. */
export function ProjectsView(): React.JSX.Element {
  const projects = useProjects((state) => state.projects)
  const openProject = useProjects((state) => state.currentId)
  const designs = useCad((state) => state.designs)
  const filing = useFiling((state) => state.filing)
  const savedAt = useUi((state) => state.savedAt)
  const go = useUi((state) => state.go)
  const [folder, setFolder] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState<Order>('edited')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => void refreshPictures(), [])

  const conversations = useChat((state) => state.conversations)

  const works = worksFrom(projects, designs)
  /** Conversations somebody filed here, such as reports from ULTRON. */
  const filed = conversations.filter(({ id }) => filing[id] !== undefined)
  const selected = works.find(({ id }) => id === selectedId)
  const wanted = search.trim().toLowerCase()
  const notes = filed.filter(({ id, title }) => (folder === null || filing[id] === folder) && title.toLowerCase().includes(wanted))
  const shown = works.filter(({ id, name }) => (folder === null || filing[id] === folder) && name.toLowerCase().includes(wanted)).toSorted(ORDERS[order].compare)

  const start = (): void => {
    useProjects.getState().create()
    // It belongs where the user is looking.
    if (folder) void useFiling.getState().fileNew({ kind: 'projects', id: useProjects.getState().currentId }, folder)
    go('studio')
  }

  return (
    <Page
      title="Projects"
      description={`Your 3D scenes and CAD designs. Everything saves itself${savedAt ? `, last at ${formatWhen(savedAt)}` : ''}.`}
      action={
        <Button primary onClick={start} className="shrink-0">
          New project
        </Button>
      }
    >
      <div className="@container flex h-full min-h-0 gap-6">
        <div className={`min-w-0 flex-1 space-y-4 overflow-y-auto pt-0.5 pr-1 pb-6 ${selected ? 'hidden @xl:block' : ''}`}>
          <div className="flex gap-2">
            <input type="search" aria-label="Search projects" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} className="field py-1.5!" />
            <select aria-label="Order" value={order} onChange={(event) => setOrder(event.target.value as Order)} className="field w-auto! py-1.5!">
              {Object.entries(ORDERS).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <FolderTabs works={works} others={filed.map(({ id }) => id)} current={folder} onPick={setFolder} />
          {shown.length === 0 && notes.length > 0 ? null : shown.length === 0 ? (
            <p className="py-8 text-center text-mute">{wanted ? 'Nothing matches your search.' : 'This folder is empty. Drag projects onto its name.'}</p>
          ) : (
            <ul aria-label="Projects" className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
              {shown.map((work) => (
                <Card key={work.id} work={work} selected={work.id === selectedId} isOpen={work.id === openProject} onSelect={() => setSelectedId(work.id === selectedId ? null : work.id)} />
              ))}
            </ul>
          )}
          {notes.length > 0 && (
            <section>
              <h3 className="mb-1 font-medium">Reports and conversations</h3>
              <ul className="divide-y divide-line border-y border-line">
                {notes.map(({ id, title, updatedAt }) => (
                  <li key={id}>
                    <button type="button" onClick={() => openItem({ kind: 'conversations', id })} className="flex w-full items-baseline gap-4 py-2 text-left transition hover:text-cyan">
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      <span className="shrink-0 text-sm text-mute">{formatWhen(updatedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {selected && <WorkDetails key={selected.id} work={selected} onClose={() => setSelectedId(null)} />}
      </div>
    </Page>
  )
}
