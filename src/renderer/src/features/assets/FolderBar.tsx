import { useState } from 'react'
import { ConfirmButton } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { useAssets } from '@/stores/assets'
import { carriesAsset, draggedAsset } from './dragAsset'

interface Props {
  /** Null shows everything. */
  current: string | null
  onPick: (folder: string | null) => void
}

const TAB = 'rounded-lg px-3 py-1.5 text-mute transition hover:bg-raised hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan'

/** Folders to look through. A model can be dragged onto one. */
export function FolderBar({ current, onPick }: Props): React.JSX.Element {
  const { folders, assets, change, setFolders, renameFolder } = useAssets()
  const [target, setTarget] = useState<string | null>(null)
  /** The folder being named: a new one is ''. */
  const [editing, setEditing] = useState<string | null>(null)

  const finish = (value: string): void => {
    const name = value.trim().slice(0, 80)
    setEditing(null)
    if (!name || name === editing || folders.includes(name)) return
    if (editing) void renameFolder(editing, name)
    else void setFolders([...folders, name])
    onPick(name)
  }
  const tab = (folder: string | null, label: string, count: number): React.JSX.Element => (
    <button
      key={label}
      type="button"
      aria-pressed={current === folder}
      onClick={() => onPick(folder)}
      onDragOver={(event) => {
        if (!carriesAsset(event.dataTransfer)) return
        event.preventDefault()
        setTarget(label)
      }}
      onDragLeave={() => setTarget(null)}
      onDrop={(event) => {
        event.preventDefault()
        setTarget(null)
        const id = draggedAsset(event.dataTransfer)
        if (id) void change({ id, folder: folder ?? '' })
      }}
      className={`${TAB} ${target === label ? 'bg-raised outline-2 -outline-offset-2 outline-cyan' : ''}`}
    >
      {label} <span className="text-sm tabular-nums opacity-70">{count}</span>
    </button>
  )

  return (
    <div role="group" aria-label="Folders" className="flex flex-wrap items-center gap-1">
      {tab(null, 'All', assets.length)}
      {folders.map((folder) => tab(folder, folder, assets.filter((asset) => asset.folder === folder).length))}
      {editing === null ? (
        <>
          <IconButton icon="plus" label="New folder" onClick={() => setEditing('')} />
          {current !== null && (
            <>
              <button type="button" onClick={() => setEditing(current)} className="rounded-lg px-3 py-1.5 text-sm text-mute hover:bg-raised hover:text-ink">
                Rename
              </button>
              <ConfirmButton
                label="Delete folder"
                target={current}
                onConfirm={() => {
                  onPick(null)
                  void setFolders(folders.filter((folder) => folder !== current))
                }}
              />
            </>
          )}
        </>
      ) : (
        <input
          autoFocus
          aria-label="Folder name"
          placeholder="Folder name"
          defaultValue={editing}
          onBlur={(event) => finish(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.currentTarget.value = ''
            event.currentTarget.blur()
          }}
          className="field w-40! py-1.5!"
        />
      )}
    </div>
  )
}
