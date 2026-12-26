import { useState } from 'react'
import { LINK_KINDS, PHYSICS_LIMITS, type Link, type LinkKind } from '@shared/physics'
import type { SceneObject, Vec3 } from '@shared/scene'
import { Button } from '@/components/Button'
import { NumberField, VectorField } from '@/components/NumberField'
import { Switch } from '@/components/Switch'
import { isSolid } from '@/features/stage/objects'
import { placeOfLink, rootOf, rootsOf } from '@/lib/physics/plan'
import { axisOn, makeLinks, pointOn, withEvent, withLink, withoutLink } from '@/lib/physics/setup'
import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'
import { EventRow } from './EventRow'
import { Labelled, Pick } from './Labelled'

const KINDS: Record<LinkKind, { label: string; hint: string }> = {
  hinge: { label: 'Hinge', hint: 'Turns around one axis. Can have a motor.' },
  slider: { label: 'Slider', hint: 'Moves along one line. Can have a motor.' },
  ball: { label: 'Ball joint', hint: 'Turns any way around one point.' },
  fixed: { label: 'Glue', hint: 'Holds two objects together. Can come apart on the timeline.' },
  spring: { label: 'Spring', hint: 'Pulls and pushes back to its own length.' },
  gear: { label: 'Gears', hint: 'Two wheels on hinges turn each other without slip. Their teeth don’t touch in the calculation.' }
}
const KIND_OPTIONS = LINK_KINDS.map((id) => ({ id, label: KINDS[id].label }))
const PLAIN: Vec3 = [1, 1, 1]
const AXES = [
  { id: 'x', label: 'X, left to right', axis: [1, 0, 0] },
  { id: 'y', label: 'Y, up', axis: [0, 1, 0] },
  { id: 'z', label: 'Z, front to back', axis: [0, 0, 1] },
  { id: 'own', label: 'At an angle', axis: null }
] as const
const WORLD = 'world'

const nameOf = (objects: SceneObject[], id: string | null): string => (id === null ? 'the world' : (objects.find((object) => object.id === id)?.name ?? 'something that is gone'))

function NewLink(): React.JSX.Element {
  const { objects, physics, selectedIds, setPhysics } = useStudio()
  const [kind, setKind] = useState<LinkKind>('hinge')
  const [first, second] = selectedIds.flatMap((id) => rootOf(objects, physics.loose, id) ?? [])
  const [pickedB, setB] = useState('')
  const [pickedA, setA] = useState(WORLD)
  const roots = rootsOf(objects, physics.loose)
  const options = objects.filter(({ id, kind: shape }) => roots.includes(id) && (isSolid(shape) || shape === 'group')).map(({ id, name }) => ({ id, label: name }))
  // The selection fills the form in, until something else is picked.
  const b = options.some(({ id }) => id === pickedB) ? pickedB : (first ?? options[0]?.id ?? '')
  const others = options.filter(({ id }) => id !== b)
  const wanted = pickedA !== WORLD && others.some(({ id }) => id === pickedA) ? pickedA : second && second !== b ? second : kind === 'gear' ? (others[0]?.id ?? '') : WORLD
  const add = (): void => {
    const made = makeLinks(objects, physics, kind, wanted === WORLD ? null : wanted, b)
    setPhysics({ ...physics, links: [...physics.links, ...made] })
    usePhysics.getState().set({ linkId: made.at(-1)?.id ?? null })
  }
  if (options.length === 0) return <p className="p-3 text-sm text-mute">Links hold objects together. There are none yet.</p>
  return (
    <section aria-label="New link" className="space-y-2 p-3 text-sm">
      <Pick label="New" value={kind} options={KIND_OPTIONS} onChange={setKind} />
      <p className="text-mute">{KINDS[kind].hint}</p>
      <Pick label="Holds" value={b} options={options} onChange={setB} />
      <Pick label="To" value={wanted} options={[...(kind === 'gear' ? [] : [{ id: WORLD, label: 'The world' }]), ...others]} onChange={setA} />
      <Button className="w-full py-1.5!" disabled={!b || !wanted || physics.links.length >= PHYSICS_LIMITS.links - 2} onClick={add}>
        Add link
      </Button>
    </section>
  )
}

function Details({ link }: { link: Link }): React.JSX.Element {
  const { objects, physics, setPhysics } = useStudio()
  const time = usePhysics((state) => state.time)
  const change = (patch: Partial<Link>): void => setPhysics(withLink(physics, link.id, patch))
  const place = placeOfLink(objects, link)
  const along = AXES.find(({ axis }) => axis && Math.abs(axis[0] * place.axis[0] + axis[1] * place.axis[1] + axis[2] * place.axis[2]) > 0.9999)?.id ?? 'own'
  const turning = link.kind === 'hinge'
  const { motor, limits, spring } = link
  const unit = turning ? 'rpm' : 'mm/s'
  const events = physics.events.filter(({ what }) => what === link.id)
  const at = Math.round(time * 100) / 100 || 1
  const canRelease = link.kind !== 'gear' && !events.some((event) => event.do === 'release')
  const least = turning ? -360 : -PHYSICS_LIMITS.far
  /** Moving the place of a spring's end on `b` keeps its own length. */
  const setAt = (point: Vec3): void => change({ at: pointOn(objects, link.b, point) })

  return (
    <div className="space-y-3 border-t border-line p-3 text-sm">
      {link.kind === 'gear' ? (
        <Labelled label="Turns for each turn of the first" unit="×">
          <NumberField label="Ratio" value={link.ratio} onCommit={(ratio) => ratio !== 0 && change({ ratio })} />
        </Labelled>
      ) : (
        <VectorField label={link.kind === 'spring' ? `End on ${nameOf(objects, link.b)}` : 'Place'} unit="mm" value={place.at.map((value) => Math.round(value * 1000) / 1000) as Vec3} factor={PLAIN} onCommit={setAt} />
      )}
      {(turning || link.kind === 'slider') && (
        <>
          <Pick label="Along" value={along} options={AXES.filter(({ id }) => id !== 'own' || along === 'own')} onChange={(id) => {
            const axis = AXES.find((entry) => entry.id === id)?.axis
            if (axis) change({ axis: axisOn(objects, link.b, [...axis]) })
          }} />
          <Switch label="Limits" checked={limits !== null} onChange={(on) => change({ limits: on ? (turning ? [-45, 45] : [-20, 20]) : null })} />
          {limits && (
            <>
              <Labelled label="Back to" unit={turning ? '°' : 'mm'}>
                <NumberField label="Lower limit" min={least} value={limits[0]} onCommit={(low) => change({ limits: [Math.min(0, low), limits[1]] })} />
              </Labelled>
              <Labelled label="On to" unit={turning ? '°' : 'mm'}>
                <NumberField label="Upper limit" min={0} value={limits[1]} onCommit={(high) => change({ limits: [limits[0], turning ? Math.min(360, high) : high] })} />
              </Labelled>
            </>
          )}
          <Switch label="Motor" checked={motor !== null} onChange={(on) => change({ motor: on ? { speed: turning ? 60 : 50, force: turning ? 500 : 10 } : null })} />
          {motor && (
            <>
              <Labelled label="Speed" unit={unit}>
                <NumberField label="Motor speed" value={motor.speed} onCommit={(speed) => change({ motor: { ...motor, speed } })} />
              </Labelled>
              <Labelled label="Strength" unit={turning ? 'N·mm' : 'N'}>
                <NumberField label="Motor strength" min={0} value={motor.force} onCommit={(force) => change({ motor: { ...motor, force: Math.min(force, PHYSICS_LIMITS.force) } })} />
              </Labelled>
            </>
          )}
        </>
      )}
      {link.kind === 'spring' && (
        <>
          <VectorField label={`End on ${nameOf(objects, link.a)}`} unit="mm" value={place.from.map((value) => Math.round(value * 1000) / 1000) as Vec3} factor={PLAIN} onCommit={(from) => change({ from: pointOn(objects, link.a, from) })} />
          <Labelled label="Own length" unit="mm">
            <NumberField label="Length of the spring" min={0} value={spring.length} onCommit={(length) => change({ spring: { ...spring, length } })} />
          </Labelled>
          <Labelled label="Stiffness" unit="N/m">
            <NumberField label="Stiffness" min={0} value={spring.stiffness * 1000} onCommit={(stiffness) => change({ spring: { ...spring, stiffness: stiffness / 1000 } })} />
          </Labelled>
          <Labelled label="Damping" unit="N·s/m">
            <NumberField label="Damping" min={0} value={spring.damping * 1000} onCommit={(damping) => change({ spring: { ...spring, damping: damping / 1000 } })} />
          </Labelled>
        </>
      )}
      {events.length > 0 && (
        <ul className="space-y-2">
          {events.map((event) => (
            <EventRow key={event.id} event={event} unit={unit} />
          ))}
        </ul>
      )}
      {motor && (
        <Button className="w-full py-1.5!" onClick={() => setPhysics(withEvent(physics, { id: crypto.randomUUID(), at, do: 'motor', what: link.id, speed: -motor.speed }))}>
          Change the motor at {at} s
        </Button>
      )}
      {canRelease && (
        <Button className="w-full py-1.5!" onClick={() => setPhysics(withEvent(physics, { id: crypto.randomUUID(), at, do: 'release', what: link.id }))}>
          Take apart at {at} s
        </Button>
      )}
      <Button className="w-full py-1.5!" onClick={() => setPhysics(withoutLink(physics, link.id))}>
        Remove link
      </Button>
    </div>
  )
}

export function LinksTab(): React.JSX.Element {
  const { objects, physics } = useStudio()
  const linkId = usePhysics((state) => state.linkId)
  const { set } = usePhysics.getState()
  return (
    <div className="divide-y divide-line">
      <NewLink />
      <ul className="divide-y divide-line">
        {physics.links.map((link) => {
          const open = link.id === linkId
          return (
            <li key={link.id}>
              <button type="button" aria-expanded={open} onClick={() => set({ linkId: open ? null : link.id })} className="w-full px-3 py-2 text-left text-sm transition hover:bg-raised aria-expanded:text-cyan">
                <span className="block font-medium">{KINDS[link.kind].label}</span>
                <span className="block truncate text-mute">
                  {nameOf(objects, link.b)} to {nameOf(objects, link.a)}
                </span>
              </button>
              {open && <Details link={link} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
