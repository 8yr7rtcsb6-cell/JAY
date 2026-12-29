import type { Picked } from '@/lib/cad/place'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { useCad } from '@/stores/cad'

const exact = (value: number, digits = 3): string => value.toLocaleString(undefined, { maximumFractionDigits: digits })

const FACES = { plane: 'Flat face', cylinder: 'Round face', cone: 'Cone', sphere: 'Sphere', torus: 'Rounded face', other: 'Curved face' }
const EDGES = { line: 'Straight edge', circle: 'Round edge', other: 'Curved edge' }

function describe(picked: Picked): string {
  const { facts } = picked
  if (picked.kind === 'edge') {
    const { kind, length } = picked.facts
    return `${EDGES[kind]}, ${exact(length)} mm long${facts.radius ? `, Ø ${exact(facts.radius * 2)} mm` : ''}`
  }
  const { kind, area } = picked.facts
  const round = facts.radius ? (kind === 'torus' ? `, R ${exact(facts.radius)} mm` : `, Ø ${exact(facts.radius * 2)} mm`) : ''
  return `${picked.facts.cut ? 'Cut face' : FACES[kind]}${round}, ${exact(area)} mm²`
}

/** Exact sizes of what is picked, straight from the CAD engine. */
export function MeasureBar(): React.JSX.Element | null {
  const { picks, measured, spread, pick, bringTogether, mode, pickingFor } = useCad()
  const [first, second] = picks
  if (!first) return null
  const more = picks.length > 2 || (pickingFor !== null && picks.length > 1)
  return (
    <div role="status" className="glass flex max-w-full animate-enter items-start gap-2 py-1.5 pr-1.5 pl-4">
      <div className="py-1.5">
        {more ? (
          <p>{picks.length} edges picked</p>
        ) : (
          picks.map((picked) => (
            <p key={`${picked.part} ${picked.kind} ${picked.index}`} className={second ? 'text-sm text-mute' : ''}>
              {describe(picked)}
            </p>
          ))
        )}
        {measured && (
          <p className="tabular-nums">
            {exact(measured.distance)} mm apart
            {measured.axes !== undefined && `, ${exact(measured.axes)} mm between the axes`}
            {measured.angle !== undefined && `, ${exact(measured.angle, 2)}°`}
            {spread > 0 && <span className="block text-sm text-mute">As assembled, not as exploded</span>}
          </p>
        )}
        {!second && !pickingFor && <p className="text-sm text-mute">Shift-click another one to measure between them</p>}
      </div>
      {second && !more && first.part !== second.part && mode === 'model' && (
        <Button
          className="mt-0.5 shrink-0 py-1! text-sm"
          title="Moves the second part so both faces lie in one plane, or both round ones share an axis"
          onClick={bringTogether}
        >
          Bring together
        </Button>
      )}
      <IconButton icon="close" label="Clear selection" onClick={() => pick(null, false)} />
    </div>
  )
}
