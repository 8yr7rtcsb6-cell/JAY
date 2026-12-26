import type { TimelineEvent } from '@shared/physics'
import { PHYSICS_LIMITS } from '@shared/physics'
import { IconButton } from '@/components/IconButton'
import { NumberField, VectorField } from '@/components/NumberField'
import { withEvent, withoutEvent } from '@/lib/physics/setup'
import { runLength } from '@/stores/plan'
import { useStudio } from '@/stores/studio'
import { Labelled } from './Labelled'

const TITLES = { push: 'Push', motor: 'Change the motor', release: 'Let go' }

/** Something planned for a moment in the run, with everything about it to change. */
export function EventRow({ event, unit }: { event: TimelineEvent; unit?: string }): React.JSX.Element {
  const { physics, setPhysics } = useStudio()
  const change = (next: TimelineEvent): void => setPhysics(withEvent(physics, next))
  const seconds = runLength(physics.settings.seconds)
  return (
    <li className="space-y-2 rounded-lg bg-abyss/50 p-2">
      <div className="flex items-center justify-between">
        <span className="font-medium">{TITLES[event.do]}</span>
        <IconButton icon="trash" label={`Remove: ${TITLES[event.do]} at ${event.at} s`} className="size-7!" onClick={() => setPhysics(withoutEvent(physics, event.id))} />
      </div>
      <Labelled label="At" unit="s">
        <NumberField label="At, in seconds" min={0} value={event.at} onCommit={(at) => change({ ...event, at: Math.min(at, PHYSICS_LIMITS.seconds.max) })} />
      </Labelled>
      {event.at > seconds && <p className="text-amber">The run ends before this, at {seconds} s.</p>}
      {event.do === 'push' && (
        <>
          <Labelled label="For" unit="s">
            <NumberField label="How long, in seconds" min={0.01} value={event.lasts} onCommit={(lasts) => change({ ...event, lasts: Math.min(lasts, PHYSICS_LIMITS.seconds.max) })} />
          </Labelled>
          <VectorField label="Force" unit="N" value={event.force} factor={[1, 1, 1]} onCommit={(force) => change({ ...event, force })} />
        </>
      )}
      {event.do === 'motor' && (
        <Labelled label="New speed" unit={unit ?? ''}>
          <NumberField label="New speed" value={event.speed} onCommit={(speed) => change({ ...event, speed })} />
        </Labelled>
      )}
    </li>
  )
}
