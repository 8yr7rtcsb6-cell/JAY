import { useState } from 'react'
import { ConfirmButton } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { NameField } from '@/components/NameField'
import { useFiling } from '@/stores/filing'
import { carriesWork, draggedWork } from './dragWork'
import type { Work } from './work'

interface Props {
  works: Work[]
  /** Ids of what else is filed. */
  others?: string[]
  /** Null shows everything. */
  current: string | null
  onPick: (folder: string | null) => void
}

const TAB = 'rounded-lg px-3 py-1.5 text-mute transition hover:bg-raised hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan'

/** Project folders. Work can be dragged onto one. */
export function FolderTabs({ works, others = [], current, onPick }: Props): React.JSX.Element {
  const { folders, filing } = useFiling()
  const { addFolder, renameFolder, removeFolder, file } = useFiling.getState()
  const [target, setTarget] = useState<string | null>(null)
  const [editing, setEditing] = useState<'new' | 'name' | null>(null)
  const open = folders.find(({ id }) => id === current)

  const save = (name: string): void => {
    const known = folders.find((folder) => folder.name.toLowerCase() === name.toLowerCase() && (editing === 'new' || folder.id !== current))
    if (known) return onPick(known.id)
    if (editing === 'name' && open) renameFolder(open.id, name)
    else onPick(addFolder(name))
  }
  const tab = (id: string | null, name: string, count: number): React.JSX.Element => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={current === id}
      onClick={() => onPick(id)}
      onDragOver={(event) => {
        if (!carriesWork(event.dataTransfer)) return
        event.preventDefault()
        setTarget(id ?? 'all')
      }}
      onDragLeave={() => setTarget(null)}
      onDrop={(event) => {
        event.preventDefault()
        setTarget(null)
        const dragged = draggedWork(event.dataTransfer)
        const work = works.find((entry) => entry.id === dragged)
        if (work) file([{ kind: work.kind, id: work.id }], id)
      }}
      className={`max-w-56 truncate ${TAB} ${target === (id ?? 'all') ? 'bg-raised outline-2 -outline-offset-2 outline-cyan' : ''}`}
    >
      {name} <span className="text-sm tabular-nums opacity-70">{count}</span>
    </button>
  )

  return (
    <div role="group" aria-label="Project folders" className="flex flex-wrap items-center gap-1">
      {tab(null, 'All', works.length)}
      {folders.map(({ id, name }) => tab(id, name, [...works.map((work) => work.id), ...others].filter((entry) => filing[entry] === id).length))}
      {editing ? (
        <NameField
          autoFocus
          label="Folder name"
          value={editing === 'name' ? (open?.name ?? '') : ''}
          onSave={save}
          onDone={() => setEditing(null)}
          className="w-44! py-1.5!"
        />
      ) : (
        <>
          <IconButton icon="plus" label="New folder" onClick={() => setEditing('new')} />
          {open && (
            <>
              <button type="button" onClick={() => setEditing('name')} className="rounded-lg px-3 py-1.5 text-sm text-mute hover:bg-raised hover:text-ink">
                Rename
              </button>
              <ConfirmButton
                label="Delete folder"
                target={open.name}
                onConfirm={() => {
                  onPick(null)
                  removeFolder(open.id)
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}
