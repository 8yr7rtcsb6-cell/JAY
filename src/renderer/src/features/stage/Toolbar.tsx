import { useKeyLabels } from '@/lib/keys'
import { IconButton } from '@/components/IconButton'
import { GRID_STEPS, useStudio, type Tool } from '@/stores/studio'

const TOOLS: { tool: Tool; label: string }[] = [
  { tool: 'select', label: 'Select' },
  { tool: 'translate', label: 'Move' },
  { tool: 'rotate', label: 'Rotate' },
  { tool: 'scale', label: 'Resize' }
]

const Divider = (): React.JSX.Element => <span className="mx-1 h-5 w-px bg-line" />

interface Props {
  onFrame: () => void
}

export function Toolbar({ onFrame }: Props): React.JSX.Element {
  const { tool, snap, gridStep, past, future, selectedIds } = useStudio()
  const { setTool, toggleSnap, setGridStep, group, duplicate, remove, undo, redo } = useStudio.getState()
  const withKeys = useKeyLabels()
  const nothingSelected = selectedIds.length === 0

  return (
    <div
      role="toolbar"
      aria-label="Modelling tools"
      className="glass flex animate-enter flex-wrap items-center p-1"
    >
      {TOOLS.map(({ tool: entry, label }) => (
        <IconButton
          key={entry}
          icon={entry}
          label={withKeys(label, entry)}
          pressed={tool === entry}
          onClick={() => setTool(entry)}
        />
      ))}
      <Divider />
      <IconButton
        icon="snap"
        label={`Snap to ${gridStep} mm, 15° and quarter sizes`}
        pressed={snap}
        onClick={toggleSnap}
      />
      <select
        aria-label="Grid step"
        title="Grid step"
        value={gridStep}
        onChange={(event) => setGridStep(Number(event.target.value))}
        className="no-drag h-9 rounded-lg bg-transparent px-1 text-sm text-mute transition hover:bg-raised hover:text-ink [&>option]:bg-hull"
      >
        {GRID_STEPS.map((step) => (
          <option key={step} value={step}>
            {step} mm
          </option>
        ))}
      </select>
      <IconButton icon="frame" label={withKeys('Fit in view', 'frame')} onClick={onFrame} />
      <Divider />
      <IconButton icon="group" label={withKeys('Group', 'group')} disabled={nothingSelected} onClick={group} />
      <IconButton
        icon="duplicate"
        label={withKeys('Duplicate', 'duplicate')}
        disabled={nothingSelected}
        onClick={duplicate}
      />
      <IconButton
        icon="trash"
        label={withKeys('Delete', 'delete')}
        disabled={nothingSelected}
        onClick={remove}
      />
      <Divider />
      <IconButton icon="undo" label={withKeys('Undo', 'undo')} disabled={past.length === 0} onClick={undo} />
      <IconButton
        icon="redo"
        label={withKeys('Redo', 'redo')}
        disabled={future.length === 0}
        onClick={redo}
      />
    </div>
  )
}
