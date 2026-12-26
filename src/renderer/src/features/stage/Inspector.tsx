import { useEffect, useState } from 'react'
import type { SceneObject, Vec3 } from '@shared/scene'
import { Button } from '@/components/Button'
import { VectorField } from '@/components/NumberField'
import { Slider } from '@/components/Slider'
import { useAssets } from '@/stores/assets'
import { useStudio } from '@/stores/studio'
import { ColorField } from './ColorField'
import { LightPanel } from './LightPanel'
import { MaterialPanel } from './MaterialPanel'
import { sizeOf } from './body'
import { isSolid } from './objects'
import { MeshTools } from './MeshTools'
import { Origin } from './Origin'
import { Outliner } from './Outliner'
import { canAttach, withContents } from './tree'

const DEGREES = 180 / Math.PI
const PLAIN: Vec3 = [1, 1, 1]
/** Shapes are resized in millimetres, groups by a factor. */
const SMALLEST = { mm: 0.1, '×': 0.02 }

function SizeField({ object }: { object: SceneObject }): React.JSX.Element {
  const update = useStudio((state) => state.update)
  const [locked, setLocked] = useState(false)
  // The size of an imported body is known once its model is open.
  useAssets((state) => state.opened[object.source?.asset ?? '']?.status)
  const size = sizeOf(object)
  const unit = size ? 'mm' : '×'

  const commit = (next: Vec3, axis: number): void => {
    const ratio = (next[axis] ?? 1) / (object.scale[axis] ?? 1)
    const [x, y, z] = object.scale
    update(object.id, { scale: locked ? [x * ratio, y * ratio, z * ratio] : next })
  }

  return (
    <div>
      <VectorField
        label="Size"
        unit={unit}
        value={object.scale}
        factor={size ? [size[0] || 1, size[1] || 1, size[2] || 1] : PLAIN}
        min={SMALLEST[unit]}
        onCommit={commit}
      />
      <label className="mt-1.5 flex items-center gap-2 text-sm text-mute">
        <input
          type="checkbox"
          checked={locked}
          onChange={(event) => setLocked(event.target.checked)}
          className="accent-cyan"
        />
        Keep proportions
      </label>
    </div>
  )
}

function Properties({ object }: { object: SceneObject }): React.JSX.Element {
  const { objects, update, attach } = useStudio()
  const [name, setName] = useState(object.name)
  useEffect(() => setName(object.name), [object.name])
  const opened = useAssets((state) => state.opened[object.source?.asset ?? ''])

  const rename = (): void => {
    if (!name.trim()) setName(object.name)
    else if (name.trim() !== object.name) update(object.id, { name: name.trim() })
  }

  return (
    <div className="space-y-3 p-3">
      <input
        aria-label="Object name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={rename}
        onKeyDown={(event) => event.key === 'Enter' && rename()}
        className="field py-1! font-medium"
      />
      <Origin objects={objects} object={object} />
      {opened?.status === 'failed' && (
        <p role="alert" className="text-sm text-amber">
          {opened.message}
        </p>
      )}
      {objects.length > 1 && (
        <label className="flex items-center gap-2 text-sm text-mute">
          Inside
          <select
            value={object.parentId ?? ''}
            onChange={(event) => attach([object.id], event.target.value || null)}
            className="field min-w-0 flex-1 py-1! text-ink"
          >
            <option value="">Nothing</option>
            {objects
              .filter(({ id }) => canAttach(objects, [object.id], id))
              .map(({ id, name: label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
      )}
      <VectorField
        label="Position"
        unit="mm"
        value={object.position}
        factor={PLAIN}
        onCommit={(position) => update(object.id, { position })}
      />
      {object.kind === 'lamp' ? (
        <LampFields lamp={object} />
      ) : (
        <>
          <VectorField
            label="Rotation"
            unit="°"
            value={object.rotation}
            factor={[DEGREES, DEGREES, DEGREES]}
            onCommit={(rotation) => update(object.id, { rotation })}
          />
          <SizeField object={object} />
        </>
      )}
    </div>
  )
}

function LampFields({ lamp }: { lamp: SceneObject }): React.JSX.Element {
  const update = useStudio((state) => state.update)
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        Colour
        <ColorField label="Colour of the lamp" value={lamp.color} onChange={(color) => update(lamp.id, { color })} />
      </div>
      <Slider
        label="Brightness"
        hint="The first four lamps cast shadows."
        value={lamp.brightness}
        show={(value) => `${Math.round(value * 100)}%`}
        onChange={(brightness) => update(lamp.id, { brightness })}
      />
    </div>
  )
}

/**
 * What the selection is made of. Studio also shows the list of objects, and the light while
 * nothing is selected.
 */
export function Inspector({ studio }: { studio: boolean }): React.JSX.Element | null {
  const { objects, selectedIds, ungroup } = useStudio()
  const selection = objects.filter(({ id }) => selectedIds.includes(id))
  const [only] = selection
  if (!only && !studio) return null
  const shapes = withContents(objects, selectedIds).filter(({ kind }) => isSolid(kind))

  return (
    <aside
      aria-label="Inspector"
      className="glass flex max-h-full w-60 animate-enter flex-col divide-y divide-line overflow-y-auto"
    >
      {studio && objects.length > 0 && <Outliner />}
      {!only && <LightPanel />}
      {only && selection.length === 1 && <Properties key={only.id} object={only} />}
      {selection.length > 1 && <p className="p-3 font-medium">{selection.length} objects selected</p>}
      {selection.some(({ kind }) => kind === 'group') && (
        <div className="p-3">
          <Button onClick={ungroup} className="w-full py-1.5!">
            Ungroup
          </Button>
        </div>
      )}
      <MaterialPanel shapes={shapes} />
      {studio && <MeshTools />}
    </aside>
  )
}
