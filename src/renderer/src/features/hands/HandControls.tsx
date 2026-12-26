import type { ShortcutId } from '@shared/shortcuts'
import { useKeyLabels } from '@/lib/keys'
import { useGrab, type HandPath } from '@/stores/grab'
import { useHands } from '@/stores/hands'
import { useStudio } from '@/stores/studio'

const PATHS: { path: HandPath; label: string; hint: string; key?: ShortcutId }[] = [
  { path: 'upright', label: 'Upright', hint: 'Left, right, up and down' },
  { path: 'floor', label: 'Floor', hint: 'Along the grid. Raise your hand to move away' },
  { path: 'x', label: 'X', hint: 'Only along and around X', key: 'lock:x' },
  { path: 'y', label: 'Y', hint: 'Only along and around Y', key: 'lock:y' },
  { path: 'z', label: 'Z', hint: 'Only along and around Z', key: 'lock:z' }
]
/** Pixels per metre. Smaller hands are too coarse to follow. */
const TOO_FAR = 500

function useStatus(): { text: string; problem?: boolean } {
  const status = useHands((state) => state.status)
  const error = useHands((state) => state.error)
  const seen = useGrab((state) => state.cursors.length > 0)
  const far = useGrab((state) => state.cursors.some(({ closeness }) => closeness < TOO_FAR))
  const hover = useGrab((state) => state.hover)
  const held = useGrab((state) => state.held)
  const target = held?.id ?? hover
  const name = useStudio((state) => state.objects.find(({ id }) => id === target)?.name)

  if (error) return { text: error, problem: true }
  if (status !== 'tracking') return { text: 'Getting ready to follow your hands' }
  if (held) return { text: `${held.doing === 'move' ? 'Moving' : 'Resizing'} ${name}` }
  if (!seen) return { text: 'Hold your hands up to the camera' }
  if (far) return { text: 'Come a little closer to the camera' }
  return { text: name ? `Pinch to grab ${name}` : 'Pinch an object to grab it' }
}

/** What the hands are doing in the 3D workspace, and which way they move things. */
export function HandControls(): React.JSX.Element {
  const path = useGrab((state) => state.path)
  const setPath = useGrab((state) => state.setPath)
  const withKeys = useKeyLabels()
  const { text, problem } = useStatus()
  return (
    <section aria-label="Hand control" className="glass w-fit max-w-full animate-enter p-2">
      <div role="radiogroup" aria-label="Move with hands" className="flex gap-0.5">
        {PATHS.map((entry) => (
          <button
            key={entry.path}
            type="button"
            role="radio"
            aria-checked={path === entry.path}
            title={entry.key ? withKeys(entry.hint, entry.key) : entry.hint}
            onClick={() => setPath(entry.path)}
            className="min-w-8 rounded-lg px-2.5 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink aria-checked:bg-cyan/15 aria-checked:text-cyan"
          >
            {entry.label}
          </button>
        ))}
      </div>
      <p role={problem ? 'alert' : undefined} className={`mt-1 max-w-64 truncate px-2.5 text-sm ${problem ? 'text-amber' : 'text-mute'}`}>
        {text}
      </p>
    </section>
  )
}
