import { useEffect, useState } from 'react'
import {
  AXES, EDGE_SETS, HEADS, OPENINGS, PLANES, SIDES, type CadPart, type Feature, type FeatureOf, type Join, type Point, type Profile
} from '@shared/cad'
import { Button } from '@/components/Button'
import { NumberField } from '@/components/NumberField'
import { newProfile, pointsOnCircle, pointsOnCorners, PROFILE_NAMES, readPoints, SCREWS, writePoints } from '@/lib/cad/features'
import { flatLines } from '@/lib/cad/place'
import { useCad } from '@/stores/cad'
import { SketchPad } from './SketchPad'

interface FormProps<F extends Feature = Feature> {
  feature: F
  set: (feature: Feature) => void
}

function Row({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[1fr_8rem] items-center gap-2">
      <span className="text-mute">{label}</span>
      {children}
    </div>
  )
}

function Num({ label, value, unit = 'mm', min, onCommit }: { label: string; value: number; unit?: string; min?: number; onCommit: (value: number) => void }): React.JSX.Element {
  return (
    <Row label={`${label}${unit && ` (${unit})`}`}>
      <NumberField label={label} value={value} min={min} onCommit={onCommit} />
    </Row>
  )
}

function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: Record<T, string>; onPick: (value: T) => void }): React.JSX.Element {
  return (
    <Row label={label}>
      <select aria-label={label} value={value} onChange={(event) => onPick(event.target.value as T)} className="field px-1.5! py-1! text-sm">
        {(Object.keys(options) as T[]).map((key) => (
          <option key={key} value={key}>
            {options[key]}
          </option>
        ))}
      </select>
    </Row>
  )
}

const named = <T extends string>(keys: readonly T[], names: Partial<Record<T, string>> = {}): Record<T, string> =>
  Object.fromEntries(keys.map((key) => [key, names[key] ?? key.charAt(0).toUpperCase() + key.slice(1)])) as Record<T, string>

const MODES: Record<Join, string> = { add: 'Add material', cut: 'Cut away', overlap: 'Keep overlap' }

/** One point per line, as in a table. Saved when the field is left. */
function PointList({ label, points, onCommit }: { label: string; points: Point[]; onCommit: (points: Point[]) => void }): React.JSX.Element {
  const [draft, setDraft] = useState(writePoints(points))
  const [wrong, setWrong] = useState(false)
  useEffect(() => {
    setDraft(writePoints(points))
    setWrong(false)
  }, [points])
  const commit = (): void => {
    if (draft === writePoints(points)) return setWrong(false)
    const next = readPoints(draft)
    setWrong(next === null)
    if (next) onCommit(next)
  }
  return (
    <label className="block">
      <span className="text-mute">{label}</span>
      <textarea
        value={draft}
        rows={Math.min(8, Math.max(2, points.length))}
        spellCheck={false}
        aria-invalid={wrong}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        className="field mt-1 resize-y py-1! text-sm tabular-nums"
      />
      {wrong && <span className="text-amber">Write two numbers per line, such as 10, 20.</span>}
    </label>
  )
}

function ProfileFields({ profile, across, up, seen, onChange }: { profile: Profile; across: string; up: string; seen?: (typeof PLANES)[number]; onChange: (profile: Profile) => void }): React.JSX.Element {
  const [x, y] = profile.at ?? [0, 0]
  const [drawing, setDrawing] = useState(false)
  const backdrop = (): Point[][] => {
    const { bodies, designs, partId } = useCad.getState()
    const part = designs.flatMap(({ parts }) => parts).find(({ id }) => id === partId)
    const body = bodies.find(({ id }) => id === partId)
    return seen && part && body ? flatLines(part, body, seen) : []
  }
  return (
    <>
      <Choice label="Outline" value={profile.kind} options={PROFILE_NAMES} onPick={(kind) => onChange({ ...newProfile(kind), ...(profile.at ? { at: profile.at } : {}) })} />
      <Button className="w-full py-1! text-sm" onClick={() => setDrawing(true)}>
        Draw it
      </Button>
      {drawing && <SketchPad profile={profile} across={across} up={up} backdrop={backdrop()} onDone={onChange} onClose={() => setDrawing(false)} />}
      {(profile.kind === 'rectangle' || profile.kind === 'slot') && (
        <>
          <Num label="Width" value={profile.width} onCommit={(width) => onChange({ ...profile, width })} />
          <Num label="Height" value={profile.height} onCommit={(height) => onChange({ ...profile, height })} />
        </>
      )}
      {profile.kind === 'rectangle' && (
        <Num
          label="Corner radius"
          value={profile.corner ?? 0}
          min={0}
          onCommit={(corner) => {
            const { corner: _, ...rest } = profile
            onChange(corner > 0 ? { ...rest, corner } : rest)
          }}
        />
      )}
      {profile.kind === 'circle' && <Num label="Diameter" value={profile.diameter} onCommit={(diameter) => onChange({ ...profile, diameter })} />}
      {profile.kind === 'polygon' && (
        <>
          <Num label="Sides" unit="" value={profile.sides} onCommit={(sides) => onChange({ ...profile, sides })} />
          <Num label="Across flats" value={profile.across} onCommit={(size) => onChange({ ...profile, across: size })} />
        </>
      )}
      {profile.kind === 'path' && (
        <PointList label={`Corners (${across}, ${up})`} points={profile.points} onCommit={(points) => onChange({ ...profile, points })} />
      )}
      <Num label={`Middle, ${across}`} value={x} onCommit={(next) => onChange({ ...profile, at: [next, y] })} />
      <Num label={`Middle, ${up}`} value={y} onCommit={(next) => onChange({ ...profile, at: [x, next] })} />
    </>
  )
}

/** The two directions of each plane and side. */
const DIRECTIONS = { top: ['X', 'Y'], bottom: ['X', 'Y'], front: ['X', 'Z'], back: ['X', 'Z'], left: ['Y', 'Z'], right: ['Y', 'Z'] } as const

function ExtrudeForm({ feature, set }: FormProps<FeatureOf<'extrude'>>): React.JSX.Element {
  const [across, up] = DIRECTIONS[feature.plane]
  return (
    <>
      <Choice label="Result" value={feature.mode} options={MODES} onPick={(mode) => set({ ...feature, mode })} />
      <Choice label="Drawn on" value={feature.plane} options={named(PLANES, { top: 'Top (XY)', front: 'Front (XZ)', right: 'Side (YZ)' })} onPick={(plane) => set({ ...feature, plane })} />
      <ProfileFields profile={feature.profile} across={across} up={up} seen={feature.plane} onChange={(profile) => set({ ...feature, profile })} />
      <Num label="Distance" value={feature.distance} onCommit={(distance) => set({ ...feature, distance })} />
      <Num label="Starts at" value={feature.offset ?? 0} onCommit={(offset) => set({ ...feature, offset })} />
      <label className="flex items-center gap-2 text-mute">
        <input type="checkbox" checked={feature.both ?? false} onChange={(event) => set({ ...feature, both: event.target.checked })} className="accent-cyan" />
        Half to each side
      </label>
    </>
  )
}

function RevolveForm({ feature, set }: FormProps<FeatureOf<'revolve'>>): React.JSX.Element {
  return (
    <>
      <Choice label="Result" value={feature.mode} options={MODES} onPick={(mode) => set({ ...feature, mode })} />
      <Choice label="Around" value={feature.axis} options={named(AXES, { x: 'X axis', y: 'Y axis', z: 'Z axis' })} onPick={(axis) => set({ ...feature, axis })} />
      <Num label="Angle" unit="°" value={feature.angle} onCommit={(angle) => set({ ...feature, angle })} />
      <ProfileFields profile={feature.profile} across="from axis" up="along axis" onChange={(profile) => set({ ...feature, profile })} />
    </>
  )
}

function HolePattern({ points, onChange }: { points: Point[]; onChange: (points: Point[]) => void }): React.JSX.Element {
  const [kind, setKind] = useState<'circle' | 'corners'>('corners')
  const [a, setA] = useState(4)
  const [size, setSize] = useState(30)
  const [height, setHeight] = useState(20)
  const middle: Point = [0, 1].map((axis) => points.reduce((sum, point) => sum + (point[axis] ?? 0), 0) / points.length) as Point
  return (
    <details>
      <summary className="cursor-pointer text-mute hover:text-ink">Several holes in a pattern</summary>
      <div className="mt-2 space-y-1.5">
        <Choice label="Pattern" value={kind} options={{ corners: 'Four corners', circle: 'On a circle' }} onPick={setKind} />
        {kind === 'circle' ? (
          <>
            <Num label="Holes" unit="" value={a} min={2} onCommit={(value) => setA(Math.min(100, Math.round(value)))} />
            <Num label="Circle diameter" value={size} min={0.1} onCommit={setSize} />
          </>
        ) : (
          <>
            <Num label="Apart, across" value={size} min={0.1} onCommit={setSize} />
            <Num label="Apart, up" value={height} min={0.1} onCommit={setHeight} />
          </>
        )}
        <Button
          className="w-full py-1! text-sm"
          onClick={() => onChange(kind === 'circle' ? pointsOnCircle(a, size, middle) : pointsOnCorners(size, height, middle))}
        >
          Place holes
        </Button>
      </div>
    </details>
  )
}

function HoleForm({ feature, set }: FormProps<FeatureOf<'hole'>>): React.JSX.Element {
  const [across, up] = DIRECTIONS[feature.side]
  const head = feature.head ?? 'plain'
  const screw = SCREWS.find(({ clearance, tap }) => feature.diameter === clearance || feature.diameter === tap)
  const fit = screw && feature.diameter === screw.tap ? 'tap' : 'clearance'

  /** Fills in what a screw of this size needs. */
  const apply = (name: string, use: 'clearance' | 'tap', nextHead = head): void => {
    const size = SCREWS.find((entry) => entry.name === name)
    if (!size) return
    const { headDiameter: _, headDepth: __, ...rest } = feature
    set({
      ...rest,
      diameter: size[use],
      head: nextHead,
      ...(nextHead === 'counterbore' ? { headDiameter: size.socket[0], headDepth: size.socket[1] } : {}),
      ...(nextHead === 'countersink' ? { headDiameter: size.flat } : {})
    })
  }
  const setHead = (next: (typeof HEADS)[number]): void => {
    if (screw) return apply(screw.name, fit, next)
    const { headDiameter: _, headDepth: __, ...rest } = feature
    set({
      ...rest,
      head: next,
      ...(next === 'plain' ? {} : { headDiameter: Math.round(feature.diameter * 180) / 100 }),
      ...(next === 'counterbore' ? { headDepth: feature.diameter } : {})
    })
  }

  return (
    <>
      <Choice label="From" value={feature.side} options={named(SIDES)} onPick={(side) => set({ ...feature, side })} />
      <Row label="Screw">
        <select aria-label="Screw" value={screw?.name ?? ''} onChange={(event) => apply(event.target.value, fit)} className="field px-1.5! py-1! text-sm">
          <option value="" disabled>
            Own size
          </option>
          {SCREWS.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </Row>
      {screw && <Choice label="Fit" value={fit} options={{ clearance: 'Goes through', tap: 'For a thread' }} onPick={(use) => apply(screw.name, use)} />}
      <Num label="Diameter" value={feature.diameter} onCommit={(diameter) => set({ ...feature, diameter })} />
      <Choice
        label="Depth"
        value={feature.depth === undefined ? 'through' : 'depth'}
        options={{ through: 'All the way', depth: 'Set depth' }}
        onPick={(pick) => {
          const { depth: _, ...rest } = feature
          set(pick === 'through' ? rest : { ...rest, depth: feature.depth ?? 10 })
        }}
      />
      {feature.depth !== undefined && <Num label="Deep" value={feature.depth} onCommit={(depth) => set({ ...feature, depth })} />}
      <Choice label="Head" value={head} options={named(HEADS, { plain: 'None' })} onPick={setHead} />
      {head !== 'plain' && <Num label="Head diameter" value={feature.headDiameter ?? 0} onCommit={(headDiameter) => set({ ...feature, headDiameter })} />}
      {head === 'counterbore' && <Num label="Head depth" value={feature.headDepth ?? 0} onCommit={(headDepth) => set({ ...feature, headDepth })} />}
      <PointList label={`Places (${across}, ${up})`} points={feature.points} onCommit={(points) => set({ ...feature, points })} />
      <HolePattern points={feature.points} onChange={(points) => set({ ...feature, points })} />
    </>
  )
}

function EdgeForm({ feature, set }: FormProps<FeatureOf<'fillet'> | FeatureOf<'chamfer'>>): React.JSX.Element {
  const picks = useCad((state) => state.picks)
  const usePicked = useCad((state) => state.usePickedEdges)
  const partId = useCad((state) => state.partId)
  const pickingFor = useCad((state) => state.pickingFor)
  const pickEdges = useCad((state) => state.pickEdges)
  const picked = picks.filter(({ kind, part }) => kind === 'edge' && part === partId).length
  const sets = EDGE_SETS.filter((entry) => entry !== 'picked' || feature.edges === 'picked')
  return (
    <>
      <Num label={feature.do === 'fillet' ? 'Radius' : 'Size'} value={feature.size} onCommit={(size) => set({ ...feature, size })} />
      <Choice
        label="Edges"
        value={feature.edges}
        options={named(sets, { picked: `${feature.near?.length ?? 0} picked`, vertical: 'Upright' }) as Record<(typeof EDGE_SETS)[number], string>}
        onPick={(edges) => {
          const { near: _, ...rest } = feature
          set({ ...rest, edges })
        }}
      />
      <Button className="w-full py-1! text-sm" onClick={pickingFor && picked > 0 ? usePicked : pickEdges}>
        {!pickingFor ? 'Pick edges' : picked === 0 ? 'Stop picking' : `Use ${picked === 1 ? 'this edge' : `these ${picked} edges`}`}
      </Button>
      {pickingFor && <p className="text-mute">Click the edges you want. The part is shown as it was before this step.</p>}
    </>
  )
}

function HollowForm({ feature, set }: FormProps<FeatureOf<'hollow'>>): React.JSX.Element {
  return (
    <>
      <Num label="Walls" value={feature.thickness} onCommit={(thickness) => set({ ...feature, thickness })} />
      <Choice label="Open side" value={feature.open ?? 'none'} options={named(OPENINGS, { none: 'None, closed' })} onPick={(open) => set({ ...feature, open })} />
    </>
  )
}

const AXIS_NAMES = named(AXES, { x: 'X', y: 'Y', z: 'Z' })
function MirrorForm({ feature, set }: FormProps<FeatureOf<'mirror'>>): React.JSX.Element {
  return (
    <>
      <Choice label="Across" value={feature.axis} options={AXIS_NAMES} onPick={(axis) => set({ ...feature, axis })} />
      <Num label="Mirror stands at" value={feature.at ?? 0} onCommit={(at) => set({ ...feature, at })} />
      <label className="flex items-center gap-2 text-mute">
        <input type="checkbox" checked={feature.alone ?? false} onChange={(event) => set({ ...feature, alone: event.target.checked })} className="accent-cyan" />
        Keep only the image
      </label>
    </>
  )
}

const AROUND = { x: ['Y', 'Z'], y: ['X', 'Z'], z: ['X', 'Y'] } as const
function RepeatForm({ feature, set }: FormProps<FeatureOf<'repeat'>>): React.JSX.Element {
  const [u, v] = feature.at ?? [0, 0]
  const [across, up] = AROUND[feature.axis]
  return (
    <>
      <Choice label="Copies" value={feature.way} options={{ line: 'In a row', circle: 'Around an axis' }} onPick={(way) => set({ ...feature, way, ...(way === 'line' ? { spacing: feature.spacing ?? 20 } : {}) })} />
      <Choice label={feature.way === 'line' ? 'Along' : 'Around'} value={feature.axis} options={AXIS_NAMES} onPick={(axis) => set({ ...feature, axis })} />
      <Num label="How many" unit="" value={feature.count} min={2} onCommit={(count) => set({ ...feature, count: Math.round(count) })} />
      {feature.way === 'line' ? (
        <Num label="Apart" value={feature.spacing ?? 20} onCommit={(spacing) => set({ ...feature, spacing })} />
      ) : (
        <>
          <Num label="Angle" unit="°" value={feature.angle ?? 360} onCommit={(angle) => set({ ...feature, angle })} />
          <Num label={`Axis at ${across}`} value={u} onCommit={(next) => set({ ...feature, at: [next, v] })} />
          <Num label={`Axis at ${up}`} value={v} onCommit={(next) => set({ ...feature, at: [u, next] })} />
        </>
      )}
    </>
  )
}

function CombineForm({ feature, set, others }: FormProps<FeatureOf<'combine'>> & { others: CadPart[] }): React.JSX.Element {
  const editPart = useCad((state) => state.editPart)
  const other = others.find(({ id }) => id === feature.part)
  return (
    <>
      <Choice label="Result" value={feature.mode} options={{ add: 'Join', cut: 'Subtract', overlap: 'Keep overlap' }} onPick={(mode) => set({ ...feature, mode })} />
      <Row label="With">
        <select aria-label="With" value={other?.id ?? ''} onChange={(event) => set({ ...feature, part: event.target.value })} className="field px-1.5! py-1! text-sm">
          {!other && <option value="">Pick a part</option>}
          {others.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Row>
      {other && (
        <label className="flex items-center gap-2 text-mute">
          <input type="checkbox" checked={!other.shown} onChange={(event) => editPart(other.id, { shown: !event.target.checked })} className="accent-cyan" />
          Hide {other.name}
        </label>
      )}
    </>
  )
}

export function FeatureForm({ feature, part, parts }: { feature: Feature; part: CadPart; parts: CadPart[] }): React.JSX.Element {
  const setFeature = useCad((state) => state.setFeature)
  const [wrong, setWrong] = useState<string | null>(null)
  useEffect(() => setWrong(null), [feature])
  const set = (next: Feature): void => setWrong(setFeature(next))

  return (
    <div className="space-y-1.5 px-3 pt-1 pb-3 text-sm">
      {feature.do === 'extrude' && <ExtrudeForm feature={feature} set={set} />}
      {feature.do === 'revolve' && <RevolveForm feature={feature} set={set} />}
      {feature.do === 'hole' && <HoleForm feature={feature} set={set} />}
      {(feature.do === 'fillet' || feature.do === 'chamfer') && <EdgeForm feature={feature} set={set} />}
      {feature.do === 'hollow' && <HollowForm feature={feature} set={set} />}
      {feature.do === 'mirror' && <MirrorForm feature={feature} set={set} />}
      {feature.do === 'repeat' && <RepeatForm feature={feature} set={set} />}
      {feature.do === 'combine' && <CombineForm feature={feature} set={set} others={parts.filter(({ id }) => id !== part.id)} />}
      {feature.do === 'body' && <p className="text-mute">An exact body from a STEP file. Its sizes are fixed, but you can add holes, fillets and more to it.</p>}
      {wrong && (
        <p role="alert" className="text-amber">
          {wrong}
        </p>
      )}
    </div>
  )
}
