import { Vector3 } from 'three'
import { useEffect, useState } from 'react'
import type { MeshFacts, MeshStep, MeshStepName } from '@shared/engineering'
import { TOOL_INFO } from '@shared/engineering'
import { Button } from '@/components/Button'
import { PlanNote } from '@/components/PlanNote'
import { NumberField } from '@/components/NumberField'
import { ModelError } from '@/lib/models/model'
import { useAssets } from '@/stores/assets'
import { useStudio } from '@/stores/studio'
import { toolOf, useTools } from '@/stores/tools'
import { useUi } from '@/stores/ui'
import { boxOf } from './bounds'
import { isSolid } from './objects'
import { openBodies, stlOf, toBlender } from './meshTools'
import { outermost, withContents } from './tree'

const SINGLE = {
  round: 'Round the edges',
  slice: 'Cut with a plane',
  hollow: 'Hollow out',
  simplify: 'Fewer triangles',
  smooth: 'Smooth',
  repair: 'Repair'
} satisfies Partial<Record<MeshStepName, string>>
const SEVERAL = { join: 'Join into one', cut: 'Subtract from the first', overlap: 'Keep the overlap' } as const
type Single = keyof typeof SINGLE
type Several = keyof typeof SEVERAL

const count = (value: number): string => value.toLocaleString()
function report({ triangles, volume, openEdges }: MeshFacts, before: MeshFacts[]): string {
  const were = before.reduce((sum, facts) => sum + facts.triangles, 0)
  const closed = openEdges === 0 ? `${(volume / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} cm³` : `not closed, ${count(openEdges)} open edges`
  return `${count(were)} → ${count(triangles)} triangles, ${closed}`
}

function Field({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[1fr_4.5rem] items-center gap-2 text-sm">
      <span className="text-mute">{label}</span>
      <NumberField label={label} value={value} onCommit={onChange} />
    </div>
  )
}

/** Changes the triangles of what is selected with Blender. Works on shapes and imported models alike. */
export function MeshTools(): React.JSX.Element | null {
  const { objects, selectedIds } = useStudio()
  const { tools, looking, look, choose } = useTools()
  const openSettings = useUi((state) => state.openSettings)
  const [open, setOpen] = useState(false)
  const [single, setSingle] = useState<Single>('round')
  const [several, setSeveral] = useState<Several>('cut')
  const [size, setSize] = useState({ round: 1, hollow: 2, simplify: 50, smooth: 1 })
  const [axis, setAxis] = useState<'x' | 'y' | 'z'>('y')
  const [at, setAt] = useState<number | null>(null)
  const [keep, setKeep] = useState<'below' | 'above'>('below')
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState<{ text: string; good: boolean } | null>(null)
  const targets = outermost(objects, selectedIds).filter((id) => withContents(objects, [id]).some(({ kind }) => isSolid(kind)))
  const chosen = targets.join()
  useEffect(() => setAt(null), [chosen, axis])
  if (targets.length === 0) return null

  const status = toolOf(tools, 'blender')
  const cutAt = at ?? Math.round(boxOf(objects, targets).getCenter(new Vector3())[axis] * 100) / 100

  const step = (): MeshStep => {
    if (targets.length > 1) return { do: 'boolean', mode: several }
    switch (single) {
      case 'round':
        return { do: single, width: size.round, segments: 4, angle: 30 }
      case 'slice':
        return { do: single, axis, at: cutAt, keep }
      case 'hollow':
        return { do: single, thickness: size.hollow }
      case 'simplify':
        return { do: single, ratio: size.simplify / 100 }
      case 'smooth':
        return { do: single, levels: size.smooth }
      case 'repair':
        return { do: single }
    }
  }
  const run = async (): Promise<void> => {
    setRunning(true)
    setMessage(null)
    try {
      await openBodies(objects, targets)
      const meshes = targets.flatMap((id) => stlOf(objects, id) ?? [])
      const reply = await window.jay.tools.mesh(toBlender(step()), meshes)
      if (!reply.ok) return setMessage(reply.cancelled ? null : { text: reply.message, good: false })
      // The user may have gone on working in the meantime.
      if (useStudio.getState().objects !== objects) {
        return setMessage({ text: 'The workspace changed while Blender was working, so nothing was replaced. Try again.', good: false })
      }
      const name = objects.find(({ id }) => id === targets[0])?.name ?? 'Model'
      await useAssets.getState().placeEdited(targets, name, reply.value.stl)
      setMessage({ text: report(reply.value.after, reply.value.before), good: true })
    } catch (error) {
      if (!(error instanceof ModelError)) console.error('A mesh step failed', error)
      setMessage({ text: error instanceof ModelError ? error.message : 'This didn’t work. Try again with other values.', good: false })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="p-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          if (!open) void look()
        }}
        className="flex w-full justify-between text-left font-medium transition-colors hover:text-cyan"
      >
        Edit with Blender <span aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && <PlanNote feature="cad" className="mt-2" />}
      {open && !status && <p className="mt-2 text-sm text-mute">Looking for Blender</p>}
      {open && status && status.state !== 'ready' && (
        <div className="mt-2 space-y-2 text-sm">
          <p className="text-mute">
            {status.state === 'missing' ? 'This needs Blender, a free program. ' : 'Blender is there, but a test job failed. '}
            <a href={TOOL_INFO.blender.site} target="_blank" rel="noreferrer" className="text-cyan underline underline-offset-3">
              Get Blender
            </a>
          </p>
          <div className="flex gap-2">
            <Button className="flex-1 px-2! py-1!" disabled={looking} onClick={() => void look(true)}>
              Look again
            </Button>
            <Button className="flex-1 px-2! py-1!" disabled={looking} onClick={() => void choose('blender')}>
              Choose
            </Button>
          </div>
          <button type="button" className="text-mute underline underline-offset-3 hover:text-ink" onClick={() => openSettings('tools')}>
            Settings
          </button>
        </div>
      )}
      {open && status?.state === 'ready' && (
        <fieldset disabled={running} className="mt-2 animate-enter space-y-2">
          {targets.length > 1 ? (
            <select aria-label="What to do" value={several} onChange={(event) => setSeveral(event.target.value as Several)} className="field py-1! text-sm">
              {Object.entries(SEVERAL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <select aria-label="What to do" value={single} onChange={(event) => setSingle(event.target.value as Single)} className="field py-1! text-sm">
              {Object.entries(SINGLE).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          )}
          {targets.length === 1 && (single === 'round' || single === 'hollow') && (
            <Field
              label={single === 'round' ? 'Radius (mm)' : 'Wall (mm)'}
              value={size[single]}
              onChange={(value) => setSize({ ...size, [single]: Math.max(0.01, value) })}
            />
          )}
          {targets.length === 1 && single === 'simplify' && (
            <Field label="Keep (%)" value={size.simplify} onChange={(value) => setSize({ ...size, simplify: Math.min(100, Math.max(1, value)) })} />
          )}
          {targets.length === 1 && single === 'smooth' && (
            <Field label="Strength (1 to 3)" value={size.smooth} onChange={(value) => setSize({ ...size, smooth: Math.min(3, Math.max(1, Math.round(value))) })} />
          )}
          {targets.length === 1 && single === 'slice' && (
            <>
              <div className="flex gap-1.5">
                <select aria-label="Across" value={axis} onChange={(event) => setAxis(event.target.value as typeof axis)} className="field px-1.5! py-1! text-sm">
                  <option value="x">Across X</option>
                  <option value="y">Across Y</option>
                  <option value="z">Across Z</option>
                </select>
                <select aria-label="Keep" value={keep} onChange={(event) => setKeep(event.target.value as typeof keep)} className="field px-1.5! py-1! text-sm">
                  <option value="below">Keep below</option>
                  <option value="above">Keep above</option>
                </select>
              </div>
              <Field label="At (mm)" value={cutAt} onChange={setAt} />
            </>
          )}
          <Button className="w-full py-1.5!" onClick={() => void run()}>
            {running ? 'Blender is working' : 'Apply'}
          </Button>
          <p className="text-sm text-mute">The result is a mesh. Textures are lost, and undo brings the old one back.</p>
        </fieldset>
      )}
      {running && (
        <Button className="mt-2 w-full py-1! text-sm" onClick={() => void window.jay.tools.cancel('blender')}>
          Stop
        </Button>
      )}
      {open && message && (
        <p role={message.good ? 'status' : 'alert'} className={`mt-2 text-sm ${message.good ? '' : 'text-amber'}`}>
          {message.text}
        </p>
      )}
    </div>
  )
}
