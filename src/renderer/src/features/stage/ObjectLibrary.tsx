import { SHAPE_KINDS } from '@shared/scene'
import { useStudio, type BasicKind } from '@/stores/studio'
import { ObjectIcon } from './ObjectIcon'
import { labelOf } from './objects'

const LIBRARY: BasicKind[] = [...SHAPE_KINDS, 'lamp']
const DRAG_TYPE = 'application/x-jay-object'

export function draggedKind(data: DataTransfer): BasicKind | null {
  const value = data.getData(DRAG_TYPE)
  return LIBRARY.find((kind) => kind === value) ?? null
}

interface Props {
  /** Whether the user's own models are shown above. */
  shelf: boolean
  onShelf: () => void
}

/** Click to add an object, or drag it to where it should go. */
export function ObjectLibrary({ shelf, onShelf }: Props): React.JSX.Element {
  const add = useStudio((state) => state.add)
  return (
    <ul aria-label="Object library" className="glass flex animate-enter overflow-x-auto p-1.5">
      {LIBRARY.map((kind) => (
        <li key={kind} className="min-w-12 flex-1">
          <button
            type="button"
            draggable
            title={`Add ${labelOf(kind).toLowerCase()}, or drag it into the workspace`}
            onClick={() => add(kind)}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, kind)
              event.dataTransfer.effectAllowed = 'copy'
            }}
            className="flex w-full flex-col items-center gap-1 rounded-lg py-2 text-[0.7rem] text-mute transition hover:-translate-y-0.5 hover:bg-raised hover:text-cyan active:scale-95"
          >
            <ObjectIcon kind={kind} />
            {labelOf(kind)}
          </button>
        </li>
      ))}
      <li className="min-w-12 flex-1">
        <button
          type="button"
          aria-expanded={shelf}
          title="Your own 3D models"
          onClick={onShelf}
          className="flex w-full flex-col items-center gap-1 rounded-lg py-2 text-[0.7rem] text-mute transition hover:-translate-y-0.5 hover:bg-raised hover:text-cyan active:scale-95 aria-expanded:bg-cyan/15 aria-expanded:text-cyan"
        >
          <ObjectIcon kind="mesh" />
          Models
        </button>
      </li>
    </ul>
  )
}
