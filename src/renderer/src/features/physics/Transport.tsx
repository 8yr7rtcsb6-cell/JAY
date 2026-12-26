import { useKeyLabels } from '@/lib/keys'
import { IconButton } from '@/components/IconButton'
import type { IconName } from '@/components/Icon'
import { FRAME_RATE } from '@/lib/physics/types'
import { usePhysics, type Shown } from '@/stores/physics'

const SPEEDS = [0.1, 0.25, 0.5, 1, 2]
const SHOWN: { id: Shown; icon: IconName; label: string }[] = [
  { id: 'paths', icon: 'path', label: 'Show paths' },
  { id: 'ghosts', icon: 'ghosts', label: 'Preview the motion as faint copies' },
  { id: 'arrows', icon: 'arrow', label: 'Show speed as arrows' },
  { id: 'shapes', icon: 'outline', label: 'Show the shapes used for collisions' }
]

export function Transport(): React.JSX.Element {
  const { playing, time, speed, shown, graph, recording, waiting } = usePhysics()
  const { play, pause, seek, set, show } = usePhysics.getState()
  const seconds = recording?.plan.seconds ?? 0
  const withKeys = useKeyLabels()
  const none = recording === null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <div className="flex items-center">
        <IconButton icon="toStart" label={withKeys('Back to the start', 'toStart')} disabled={none || time === 0} onClick={() => seek(0)} />
        <IconButton icon="stepBack" label={withKeys('One picture back', 'stepBack')} disabled={none || time === 0} onClick={() => seek(time - 1 / FRAME_RATE)} />
        <IconButton
          icon={playing ? 'pause' : 'play'}
          label={withKeys(playing ? 'Pause' : 'Play', 'play')}
          disabled={none}
          onClick={playing ? pause : play}
          className="mx-1 bg-cyan! text-abyss! hover:bg-ink!"
        />
        <IconButton icon="stepOn" label={withKeys('One picture on', 'stepOn')} disabled={none} onClick={() => seek(time + 1 / FRAME_RATE)} />
        <span className="ml-2 w-24 text-sm whitespace-nowrap tabular-nums">
          {time.toFixed(2)} <span className="text-mute">/ {seconds} s</span>
        </span>
        <select
          aria-label="Playing speed"
          title="Playing speed"
          value={speed}
          onChange={(event) => set({ speed: Number(event.target.value) })}
          className="h-9 rounded-lg bg-transparent px-1 text-sm text-mute transition hover:bg-raised hover:text-ink [&>option]:bg-hull"
        >
          {SPEEDS.map((entry) => (
            <option key={entry} value={entry}>
              {entry}×
            </option>
          ))}
        </select>
        <span role="status" className="ml-1 text-sm text-mute">
          {waiting && 'Calculating'}
        </span>
      </div>
      <div className="flex items-center">
        {SHOWN.map(({ id, icon, label }) => (
          <IconButton key={id} icon={icon} label={label} pressed={shown[id]} onClick={() => show(id)} />
        ))}
        <IconButton icon="graph" label="Show a graph" pressed={graph} onClick={() => set({ graph: !graph })} />
      </div>
    </div>
  )
}
