import { useEffect, useState } from 'react'
import type { CadBody, CadDesign, CadPart } from '@shared/cad'
import { Button, ConfirmButton } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { VectorField } from '@/components/NumberField'
import { ColorField } from '@/features/stage/ColorField'
import { ADDABLE, describe, FEATURE_NAMES, type Addable } from '@/lib/cad/features'
import { useCad } from '@/stores/cad'
import { FeatureForm } from './FeatureForm'

const ONE = [1, 1, 1] as [number, number, number]
const amount = (value: number): string => (Math.abs(value) < 0.005 ? 0 : value).toLocaleString(undefined, { maximumFractionDigits: Math.abs(value) < 100 ? 2 : 0 })

function PartFacts({ body }: { body: CadBody }): React.JSX.Element {
  const facts = {
    Size: `${body.max.map((value, axis) => amount(value - (body.min[axis] ?? 0))).join(' × ')} mm`,
    Volume: body.volume >= 1000 ? `${amount(body.volume / 1000)} cm³` : `${amount(body.volume)} mm³`,
    Surface: `${amount(body.area / 100)} cm²`,
    'Centre of mass': body.center.map(amount).join(', '),
    ...(body.solids > 1 ? { 'Separate bodies': String(body.solids) } : {})
  }
  return (
    <dl className="space-y-0.5 text-sm">
      {Object.entries(facts).map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-mute">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function PartEditor({ part, design }: { part: CadPart; design: CadDesign }): React.JSX.Element {
  const { featureId, problem, bodies, mode } = useCad()
  const { selectFeature, addFeature, removeFeature, moveFeature, editPart, standOn, duplicatePart, removePart } = useCad.getState()
  const [name, setName] = useState(part.name)
  useEffect(() => setName(part.name), [part.name])
  const body = bodies.find(({ id }) => id === part.id)
  const others = design.parts.filter(({ id }) => id !== part.id)
  const standable = body ? others.filter(({ id }) => bodies.some((entry) => entry.id === id)) : []

  const rename = (): void => {
    if (!name.trim() || editPart(part.id, { name: name.trim() })) setName(part.name)
  }

  return (
    <div className="divide-y divide-line">
      <div className="flex gap-2 p-3">
        <input
          aria-label="Name of the part"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => name !== part.name && rename()}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          className="field min-w-0 py-1! font-medium"
        />
        <ColorField label="Colour of the part" value={part.color} onChange={(color) => editPart(part.id, { color }, `color ${part.id}`)} />
      </div>
      <div className="py-1.5">
        <ol aria-label={`Features of ${part.name}`}>
          {part.features.map((feature, index) => {
            const open = feature.id === featureId
            const failed = problem?.part === part.id && problem.step === index
            return (
              <li key={feature.id} className={open ? 'bg-raised/40' : ''}>
                <div className="group flex items-center pr-1.5">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => selectFeature(open ? null : feature.id)}
                    className="min-w-0 flex-1 px-3 py-1.5 text-left transition-colors hover:text-cyan"
                  >
                    <span className={failed ? 'text-amber' : open ? 'text-cyan' : ''}>{FEATURE_NAMES[feature.do]}</span>
                    <span className="block truncate text-sm text-mute">{describe(feature, design.parts)}</span>
                  </button>
                  {open && (
                    <>
                      <IconButton icon="up" label="Earlier" className="size-7!" disabled={index === 0} onClick={() => moveFeature(feature.id, -1)} />
                      <IconButton icon="down" label="Later" className="size-7!" disabled={index === part.features.length - 1} onClick={() => moveFeature(feature.id, 1)} />
                      <IconButton icon="trash" label={`Delete ${FEATURE_NAMES[feature.do]}`} className="size-7!" onClick={() => removeFeature(feature.id)} />
                    </>
                  )}
                </div>
                {failed && (
                  <p role="alert" className="px-3 pb-2 text-sm text-amber">
                    {problem.message}
                  </p>
                )}
                {open && <FeatureForm feature={feature} part={part} parts={design.parts} />}
              </li>
            )
          })}
        </ol>
        <div className="px-3 pt-1.5 pb-1.5">
          <select
            aria-label="Add a feature"
            value=""
            onChange={(event) => addFeature(event.target.value as Addable)}
            className="field py-1.5!"
          >
            <option value="" disabled>
              Add a feature
            </option>
            {ADDABLE.map((kind) => (
              <option key={kind} value={kind} disabled={(kind === 'combine' && others.length === 0) || (part.features.length === 0 && !['extrude', 'revolve', 'combine'].includes(kind))}>
                {FEATURE_NAMES[kind]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-3 p-3">
        <VectorField label="Position" unit="mm" value={part.position} factor={ONE} onCommit={(position) => editPart(part.id, { position })} />
        <VectorField label="Rotation" unit="°" value={part.rotation} factor={ONE} onCommit={(rotation) => editPart(part.id, { rotation })} />
        {standable.length > 0 && mode === 'model' && (
          <select aria-label="Stand on another part" value="" onChange={(event) => standOn(part.id, event.target.value)} className="field py-1! text-sm">
            <option value="" disabled>
              Stand on
            </option>
            {standable.map(({ id, name: label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {body && (
        <div className="p-3">
          <PartFacts body={body} />
        </div>
      )}
      <div className="flex justify-between p-2">
        <Button className="py-1! text-sm" onClick={() => duplicatePart(part.id)}>
          Duplicate
        </Button>
        {design.parts.length > 1 && (
          <Button className="py-1! text-sm" onClick={() => removePart(part.id)}>
            Delete part
          </Button>
        )}
      </div>
    </div>
  )
}

/** The recipe: parts, what each is made of, and where it goes. */
export function PartsPanel({ design }: { design: CadDesign }): React.JSX.Element {
  const { partId, clashes, busy, removeDesign, open, selectPart, addPart, editPart, findClashes } = useCad()
  const part = design.parts.find(({ id }) => id === partId)
  const nameOf = (id: string): string => design.parts.find((entry) => entry.id === id)?.name ?? ''
  return (
    <aside aria-label="Parts and features" className="glass flex h-full w-72 flex-col divide-y divide-line overflow-y-auto">
      <div className="py-1.5">
        <ul aria-label="Parts" className="max-h-44 overflow-y-auto">
          {design.parts.map((entry) => (
            <li key={entry.id} className={`flex items-center pr-1.5 ${entry.id === partId ? 'bg-raised/60' : ''}`}>
              <button
                type="button"
                aria-pressed={entry.id === partId}
                onClick={() => selectPart(entry.id)}
                className={`flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:text-cyan aria-pressed:text-cyan ${entry.shown ? '' : 'opacity-50'}`}
              >
                <span aria-hidden className="size-3 shrink-0 rounded-sm" style={{ background: entry.color }} />
                <span className="truncate">{entry.name}</span>
              </button>
              <IconButton
                icon="look"
                label={`Show ${entry.name}`}
                pressed={entry.shown}
                className="size-7!"
                onClick={() => editPart(entry.id, { shown: !entry.shown })}
              />
            </li>
          ))}
        </ul>
        <div className="flex gap-2 px-3 pt-1.5">
          <Button className="py-1! text-sm" onClick={addPart}>
            Add part
          </Button>
          {design.parts.length > 1 && (
            <Button className="py-1! text-sm" disabled={busy !== null} onClick={() => void findClashes()}>
              Check overlaps
            </Button>
          )}
        </div>
        {clashes && (
          <div role="status" className="px-3 pt-2 text-sm">
            {clashes.length === 0 ? (
              <p className="text-mute">No parts run into each other.</p>
            ) : (
              <ul className="space-y-1 text-amber">
                {clashes.map(({ parts: [a, b], volume }) => (
                  <li key={`${a} ${b}`}>
                    {nameOf(a)} and {nameOf(b)} share {amount(volume)} mm³
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {part && <PartEditor key={part.id} part={part} design={design} />}
      <div className="mt-auto flex justify-between p-2">
        <Button className="py-1! text-sm" onClick={() => open(null)}>
          All designs
        </Button>
        <ConfirmButton label="Delete" target={design.name} onConfirm={() => removeDesign(design.id)} />
      </div>
    </aside>
  )
}
