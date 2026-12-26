import { PHYSICS_LIMITS, STUFFS, STUFF_IDS, type BodySetup, type Motion, type PathKey, type TimelineEvent } from '@shared/physics'
import type { SceneObject, Vec3 } from '@shared/scene'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { NumberField, VectorField } from '@/components/NumberField'
import { Switch } from '@/components/Switch'
import { withContents } from '@/features/stage/tree'
import { bookFor } from '@/lib/physics/book'
import { placeAt } from '@/lib/physics/path'
import { rootOf, setupOf } from '@/lib/physics/plan'
import { withBody, withEvent } from '@/lib/physics/setup'
import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'
import { EventRow } from './EventRow'
import { Labelled, Pick } from './Labelled'

const MOTION_OPTIONS: { id: Motion; label: string }[] = [
  { id: 'free', label: 'Moves freely' },
  { id: 'still', label: 'Stays put' },
  { id: 'path', label: 'Follows the timeline' }
]
const STUFF_OPTIONS = STUFF_IDS.map((id) => ({ id, label: STUFFS[id].label }))
const PLAIN: Vec3 = [1, 1, 1]

/** Newtons that make something about 0.3 m/s faster within a tenth of a second. */
const nudge = (mass: number): number => Math.max(0.01, Number((mass * 0.003).toPrecision(1)))
const three = (value: number): string => (Math.abs(value) >= 1000 ? Math.round(value).toLocaleString('en') : String(Number(value.toPrecision(3))))

/** Not every object: moments and numbers of the one that is selected. */
function Book({ index }: { index: number }): React.JSX.Element | null {
  const recording = usePhysics((state) => state.recording)
  const rows = recording ? bookFor(recording, index) : []
  if (rows.length === 0) return null
  return (
    <section aria-label="By the book" className="space-y-2 p-3 text-sm">
      <h3 className="font-medium">By the book</h3>
      {rows.map(({ what, formula, book, run, unit }) => (
        <div key={what}>
          <p>{what}</p>
          <p className="text-mute">{formula}</p>
          <p className="tabular-nums">
            {three(book)} {unit} by formula, {three(run)} {unit} here
          </p>
        </div>
      ))}
    </section>
  )
}

function Path({ setup, onChange }: { setup: BodySetup; onChange: (path: PathKey[]) => void }): React.JSX.Element {
  const time = usePhysics((state) => state.time)
  const { path } = setup
  const change = (index: number, patch: Partial<PathKey>): void => onChange(path.map((key, at) => (at === index ? { ...key, ...patch } : key)).toSorted((a, b) => a.at - b.at))
  const at = Math.round((time > 0 ? time : (path.at(-1)?.at ?? 0) + 1) * 100) / 100
  const taken = path.some((key) => key.at === at)
  return (
    <section aria-label="Positions" className="space-y-2 p-3 text-sm">
      <h3 className="font-medium">Positions</h3>
      <p className="text-mute">It starts where it stands and passes through these, counted from there.</p>
      <ol className="space-y-2">
        {path.map((key, index) => (
          <li key={index} className="space-y-2 rounded-lg bg-abyss/50 p-2">
            <div className="flex items-center gap-1">
              <div className="flex-1">
                <Labelled label="At" unit="s">
                  <NumberField label={`Time of position ${index + 1}`} min={0} value={key.at} onCommit={(next) => change(index, { at: Math.min(next, PHYSICS_LIMITS.seconds.max) })} />
                </Labelled>
              </div>
              <IconButton icon="trash" label={`Remove position ${index + 1}`} className="size-7!" onClick={() => onChange(path.filter((entry) => entry !== key))} />
            </div>
            <VectorField label="Moved" unit="mm" value={key.move} factor={PLAIN} onCommit={(move) => change(index, { move })} />
            <VectorField label="Turned" unit="°" value={key.turn} factor={PLAIN} onCommit={(turn) => change(index, { turn })} />
          </li>
        ))}
      </ol>
      <Button
        className="w-full py-1.5!"
        disabled={taken || path.length >= PHYSICS_LIMITS.path}
        onClick={() => onChange([...path, { at: Math.min(at, PHYSICS_LIMITS.seconds.max), ...placeAt(path, at) }].toSorted((a, b) => a.at - b.at))}
      >
        Add a position at {at} s
      </Button>
    </section>
  )
}

function Settings({ object, root }: { object: SceneObject; root: string }): React.JSX.Element {
  const { objects, physics, setPhysics, update } = useStudio()
  const time = usePhysics((state) => state.time)
  const recording = usePhysics((state) => state.recording)
  const setup = setupOf(physics, root)
  const stuff = STUFFS[setup.stuff]
  const change = (patch: Partial<BodySetup>): void => setPhysics(withBody(physics, root, patch))
  const index = recording?.plan.bodies.findIndex(({ id }) => id === root) ?? -1
  const mass = recording?.plan.bodies[index]?.parts.reduce((sum, part) => sum + part.mass, 0)
  const events = physics.events.filter(({ what }) => rootOf(objects, physics.loose, what) === root)
  const at = Math.round(time * 100) / 100
  const add = (event: TimelineEvent): void => setPhysics(withEvent(physics, event))
  const many = physics.events.length >= PHYSICS_LIMITS.events
  const { min, max } = PHYSICS_LIMITS.mass

  return (
    <>
      <div className="space-y-3 p-3">
        <Pick label="It" value={setup.motion} options={MOTION_OPTIONS} onChange={(motion) => change({ motion })} />
        {time === 0 && <VectorField label="Position" unit="mm" value={object.position} factor={PLAIN} onCommit={(position) => update(object.id, { position })} />}
      </div>
      <section aria-label="Material" className="space-y-2 p-3">
        <Pick label="Made of" value={setup.stuff} options={STUFF_OPTIONS} onChange={(next) => change({ stuff: next, mass: null, friction: null, bounce: null })} />
        <Labelled label="Weight" unit="g">
          <NumberField label="Weight in grams" min={min} value={setup.mass ?? mass ?? 0} onCommit={(next) => change({ mass: Math.min(next, max) })} />
        </Labelled>
        {setup.mass === null && <p className="text-sm text-mute">Worked out from its size and material.</p>}
        <Labelled label="Friction" unit="">
          <NumberField label="Friction" min={0} value={setup.friction ?? stuff.friction} onCommit={(friction) => change({ friction: Math.min(friction, 2) })} />
        </Labelled>
        <Labelled label="Bounce" unit="">
          <NumberField label="Bounce" min={0} value={setup.bounce ?? stuff.bounce} onCommit={(bounce) => change({ bounce: Math.min(bounce, 1) })} />
        </Labelled>
        {(setup.mass !== null || setup.friction !== null || setup.bounce !== null) && (
          <Button className="w-full py-1.5! text-sm" onClick={() => change({ mass: null, friction: null, bounce: null })}>
            Back to typical {stuff.label.toLowerCase()}
          </Button>
        )}
      </section>
      {setup.motion === 'free' && (
        <section aria-label="At the start" className="space-y-2 p-3">
          <VectorField label="Speed at the start" unit="mm/s" value={setup.velocity} factor={PLAIN} onCommit={(velocity) => change({ velocity })} />
          <VectorField label="Turning at the start" unit="rpm" value={setup.spin} factor={PLAIN} onCommit={(spin) => change({ spin })} />
        </section>
      )}
      {setup.motion === 'path' && <Path setup={setup} onChange={(path) => change({ path })} />}
      <section aria-label="Events" className="space-y-2 p-3 text-sm">
        <h3 className="font-medium">On the timeline</h3>
        {events.length > 0 && (
          <ul className="space-y-2">
            {events.map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </ul>
        )}
        {setup.motion === 'free' ? (
          <Button className="w-full py-1.5!" disabled={many} onClick={() => add({ id: crypto.randomUUID(), at, do: 'push', what: root, force: [nudge(mass ?? 10), 0, 0], lasts: 0.1 })}>
            Push it at {at} s
          </Button>
        ) : (
          <Button className="w-full py-1.5!" disabled={many || events.some((event) => event.do === 'release')} onClick={() => add({ id: crypto.randomUUID(), at: at || 1, do: 'release', what: root })}>
            Let go of it at {at || 1} s
          </Button>
        )}
      </section>
      {index >= 0 && <Book index={index} />}
    </>
  )
}

export function ObjectTab(): React.JSX.Element {
  const { objects, physics, selectedIds, setPhysics, select } = useStudio()
  const [selected] = selectedIds
  const root = selected ? rootOf(objects, physics.loose, selected) : null
  const object = objects.find(({ id }) => id === (root ?? selected))
  if (!object || object.kind === 'lamp') {
    return <p className="p-3 text-sm text-mute">{objects.length === 0 ? 'Open an example, or build something in Studio. It shows up here.' : 'Click an object to see how it behaves.'}</p>
  }
  // A group with loose parts isn't a body itself, and a part of one can be put back together.
  const group = object.kind === 'group' ? object : objects.find(({ id }) => id === object.parentId && physics.loose.includes(id))
  const loose = group !== undefined && physics.loose.includes(group.id)
  return (
    <div className="divide-y divide-line">
      <div className="space-y-2 p-3">
        <p className="font-medium [overflow-wrap:anywhere]">{object.name}</p>
        {selectedIds.length > 1 && <p className="text-sm text-mute">The first of {selectedIds.length} selected objects.</p>}
        {group && withContents(objects, [group.id]).length > 2 && (
          <div className="text-sm">
            <Switch
              label={group.id === object.id ? 'Parts move separately' : `Parts of ${group.name} move separately`}
              hint={loose ? undefined : 'Off, the group is one solid piece.'}
              checked={loose}
              onChange={(on) => {
                setPhysics({ ...physics, loose: on ? [...physics.loose, group.id] : physics.loose.filter((id) => id !== group.id) })
                if (!on) select(group.id)
              }}
            />
          </div>
        )}
        {!root && <p className="text-sm text-mute">Click one of its parts to set it up.</p>}
      </div>
      {root && <Settings key={root} object={object} root={root} />}
    </div>
  )
}
