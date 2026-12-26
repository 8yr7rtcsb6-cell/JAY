import { useState } from 'react'
import type { SceneObject } from '@shared/scene'
import { useStudio } from '@/stores/studio'
import { ObjectIcon } from './ObjectIcon'
import { canAttach, childrenOf } from './tree'

const DRAG_TYPE = 'application/x-jay-scene-object'

interface RowProps {
  object: SceneObject
  /** The row something is being dragged over. */
  target: string | null
  setTarget: (id: string | null) => void
}

function Row({ object, target, setTarget }: RowProps): React.JSX.Element {
  const { objects, selectedIds, select, toggle, attach } = useStudio()
  const { id, kind, name } = object
  const inside = childrenOf(objects, id)
  const selected = selectedIds.includes(id)

  /** Dragging a selected row takes the whole selection along. */
  const onDragStart = (event: React.DragEvent): void => {
    event.dataTransfer.setData(DRAG_TYPE, id)
    event.dataTransfer.effectAllowed = 'move'
    if (!selected) select(id)
  }
  const onDragOver = (event: React.DragEvent): void => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.stopPropagation()
    if (!canAttach(objects, useStudio.getState().selectedIds, id)) return setTarget(null)
    event.preventDefault()
    setTarget(id)
  }
  const onDrop = (event: React.DragEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setTarget(null)
    attach(useStudio.getState().selectedIds, id)
  }

  return (
    <li>
      <button
        type="button"
        draggable
        aria-pressed={selected}
        onClick={(event) =>
          event.shiftKey || event.ctrlKey || event.metaKey ? toggle(id) : select(selected && selectedIds.length === 1 ? null : id)
        }
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-mute transition hover:bg-raised hover:text-ink aria-pressed:bg-cyan/10 aria-pressed:text-cyan [&_svg]:size-5 [&_svg]:shrink-0 ${
          target === id ? 'bg-raised outline-2 -outline-offset-2 outline-cyan' : ''
        }`}
      >
        <ObjectIcon kind={kind} />
        <span className="truncate">{name}</span>
      </button>
      {inside.length > 0 && (
        <ul aria-label={`Inside ${name}`} className="ml-4 border-l border-line pl-1">
          {inside.map((child) => (
            <Row key={child.id} object={child} target={target} setTarget={setTarget} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** Every object and what it is attached to. Drag a row onto another to attach it. */
export function Outliner(): React.JSX.Element {
  const objects = useStudio((state) => state.objects)
  const [target, setTarget] = useState<string | null>(null)

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        setTarget(null)
      }}
      onDrop={() => useStudio.getState().attach(useStudio.getState().selectedIds, null)}
      onDragEnd={() => setTarget(null)}
      className="max-h-52 shrink-0 overflow-y-auto p-1.5 pb-4"
    >
      <ul aria-label="Objects">
        {childrenOf(objects, null).map((object) => (
          <Row key={object.id} object={object} target={target} setTarget={setTarget} />
        ))}
      </ul>
    </div>
  )
}
