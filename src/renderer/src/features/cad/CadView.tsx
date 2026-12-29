import { useEffect, useRef, useState } from 'react'
import type { CadDesign } from '@shared/cad'
import { readKeys } from '@shared/shortcuts'
import { shortcutOf } from '@/lib/keys'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { Page } from '@/components/Page'
import { Slider } from '@/components/Slider'
import { DropZone } from '@/features/assets/DropZone'
import { ImportStatus } from '@/features/assets/ImportStatus'
import { wholeBox } from '@/lib/cad/place'
import { pickedFromInput } from '@/lib/models/gather'
import { showsDesign, useAssets } from '@/stores/assets'
import { CAD_FILES, currentOf, useCad, type CadFile, type CadMode } from '@/stores/cad'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { CadCanvas } from './CadCanvas'
import { DrawingView } from './DrawingView'
import { MeasureBar } from './MeasureBar'
import { PartsPanel } from './PartsPanel'

const MODES: Record<CadMode, string> = { model: '3D', section: 'Section', drawing: 'Drawing' }

function StepButton(): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useCad((state) => state.busy !== null)
  return (
    <>
      <Button disabled={busy} onClick={() => inputRef.current?.click()}>
        Import STEP
      </Button>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept=".step,.stp"
        aria-label="STEP file"
        onChange={(event) => {
          if (event.target.files) void useAssets.getState().importFiles(pickedFromInput(event.target.files))
          event.target.value = ''
        }}
      />
    </>
  )
}

function DesignList(): React.JSX.Element {
  const { designs, create, open } = useCad()
  return (
    <Page
      title="CAD"
      description="Exact parts in millimetres. Every number stays editable."
      action={
        <div className="flex shrink-0 gap-2">
          <StepButton />
          <Button primary onClick={create}>
            New design
          </Button>
        </div>
      }
    >
      <ImportStatus className="mb-4" />
      {designs.length === 0 ? (
        <p className="py-16 text-center text-mute">Start a new design, or drop a STEP file here.</p>
      ) : (
        <ul aria-label="Designs" className="divide-y divide-line border-y border-line">
          {designs.map((design) => (
            <li key={design.id}>
              <button type="button" onClick={() => open(design.id)} className="flex w-full items-baseline justify-between gap-4 px-1 py-3 text-left transition-colors hover:text-cyan">
                <span className="truncate font-medium">{design.name}</span>
                <span className="shrink-0 text-sm text-mute">
                  {design.parts.length === 1 ? '1 part' : `${design.parts.length} parts`}, {new Date(design.updatedAt).toLocaleDateString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}

function DesignName({ design }: { design: CadDesign }): React.JSX.Element {
  const edit = useCad((state) => state.edit)
  const [name, setName] = useState(design.name)
  useEffect(() => setName(design.name), [design.name])
  const rename = (): void => {
    if (name === design.name) return
    if (!name.trim() || edit((now) => ({ ...now, name: name.trim() }))) setName(design.name)
  }
  return (
    <input
      aria-label="Name of the design"
      value={name}
      maxLength={80}
      onChange={(event) => setName(event.target.value)}
      onBlur={rename}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      className="w-32 min-w-0 rounded-lg bg-transparent px-2.5 py-1.5 font-medium outline-none hover:bg-raised focus:bg-abyss @2xl:w-44"
    />
  )
}

function SectionPanel(): React.JSX.Element | null {
  const { mode, drawingCut, cut, setCut, bodies } = useCad()
  // The bodies on screen are cut already, so the full range is remembered from before.
  const [range, setRange] = useState({ min: [-50, -50, -50], max: [50, 50, 50] })
  const design = useCad(currentOf)
  useEffect(() => {
    const box = wholeBox(bodies)
    if (box.isEmpty()) return
    setRange((now) =>
      mode === 'section' ? { min: now.min.map((value, axis) => Math.min(value, box.min.toArray()[axis] ?? value)), max: now.max.map((value, axis) => Math.max(value, box.max.toArray()[axis] ?? value)) } : { min: box.min.toArray(), max: box.max.toArray() }
    )
  }, [bodies, mode, design?.id])
  if (mode === 'model' || (mode === 'drawing' && !drawingCut)) return null
  const index = 'xyz'.indexOf(cut.axis)
  const [low, high] = [range.min[index] ?? 0, range.max[index] ?? 0]
  const step = high - low > 20 ? 0.5 : 0.1
  return (
    <div className="glass w-60 animate-enter space-y-2.5 p-3 text-sm">
      <div className="flex gap-1.5">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <button
            key={axis}
            type="button"
            aria-pressed={axis === cut.axis}
            aria-label={`Cut across ${axis.toUpperCase()}`}
            onClick={() => {
              const at = 'xyz'.indexOf(axis)
              // The side facing the user goes, so they look at the cut.
              setCut({ axis, flip: axis === 'y', at: Math.round(((range.min[at] ?? 0) + (range.max[at] ?? 0)) * 50) / 100 })
            }}
            className="flex-1 rounded-lg bg-raised py-1 text-mute transition hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan"
          >
            {axis.toUpperCase()}
          </button>
        ))}
        <Button className="py-1! text-sm" onClick={() => setCut({ ...cut, flip: !cut.flip })}>
          Other side
        </Button>
      </div>
      <Slider label="Cut at" value={cut.at} min={low + step} max={high - step} step={step} show={(value) => `${Math.round(value * 100) / 100} mm`} onChange={(at) => setCut({ ...cut, at })} />
    </div>
  )
}

function Workbench({ design }: { design: CadDesign }): React.JSX.Element {
  const { mode, past, future, bodies, spread, building, problem, busy, notice } = useCad()
  const { setMode, undo, redo, setSpread, exportAs, toWorkspace, dismiss } = useCad.getState()
  const go = useUi((state) => state.go)
  const progress = useAssets((state) => state.progress)
  const problems = useAssets((state) => state.problems)
  const objects = useStudio((state) => state.objects)
  const assets = useAssets((state) => state.assets)
  const there = showsDesign(objects, assets, design.id)
  const general = problem && !design.parts.some(({ id, features }) => id === problem.part && problem.step !== undefined && features[problem.step])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement
      if (typing) return
      const shortcut = shortcutOf(event)
      if (shortcut === 'undo') undo()
      else if (shortcut === 'redo' || (!shortcut && readKeys(event) === 'Mod+Y')) redo()
      else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [undo, redo])

  return (
    <div className="@container relative h-full animate-enter overflow-hidden rounded-xl border border-line bg-[radial-gradient(circle_at_40%_38%,var(--color-raised),var(--color-abyss)_78%)]">
      {/* What isn't covered by the panel on the right. */}
      <div className={`absolute inset-y-0 left-0 ${mode === 'drawing' ? 'right-0' : 'right-78'}`}>
        {mode === 'drawing' ? <DrawingView design={design} controls={<SectionPanel />} /> : <CadCanvas />}
        {mode !== 'drawing' && bodies.length === 0 && !building && !problem && (
          <p className="pointer-events-none absolute inset-x-0 top-1/2 px-6 text-center text-mute">Add a feature on the right to start this part.</p>
        )}
        <div className="pointer-events-none absolute inset-x-3 top-17 flex flex-col items-start gap-2 *:pointer-events-auto">
          {mode !== 'drawing' && <SectionPanel />}
        </div>
        <div className="pointer-events-none absolute right-3 bottom-15 left-3 flex flex-col items-start gap-2 *:pointer-events-auto">
          {(progress !== null || problems.length > 0) && <ImportStatus />}
          {general && (
            <p role="alert" className="glass px-4 py-2.5 text-amber">
              {problem.message}
            </p>
          )}
          {notice && (
            <div role="alert" className="glass flex items-center gap-2 py-1 pr-1 pl-4">
              <p className={notice.good ? '' : 'text-amber'}>{notice.text}</p>
              <IconButton icon="close" label="Close" onClick={dismiss} />
            </div>
          )}
          {mode !== 'drawing' && <MeasureBar />}
        </div>
        {(building || busy) && (
          <p role="status" className="glass absolute right-3 bottom-3 animate-enter px-3 py-1.5 text-sm [animation-delay:400ms]">
            {busy ?? 'Building'}
          </p>
        )}
      </div>

      <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        <div className="glass flex items-center p-1">
          <DesignName design={design} />
          <IconButton icon="undo" label="Undo" disabled={past.length === 0} onClick={undo} />
          <IconButton icon="redo" label="Redo" disabled={future.length === 0} onClick={redo} />
        </div>
        <div role="group" aria-label="View" className="glass flex shrink-0 p-1">
          {(Object.keys(MODES) as CadMode[]).map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={entry === mode}
              onClick={() => setMode(entry)}
              className="rounded-lg px-3 py-1.5 text-mute transition hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan"
            >
              {MODES[entry]}
            </button>
          ))}
        </div>
      </div>

      {mode !== 'drawing' && <div className="absolute top-17 right-3 bottom-3 flex flex-col gap-2">
        <div className="min-h-0 flex-1">
          <PartsPanel design={design} />
        </div>
        <div className="glass w-72 space-y-3 p-3">
          {bodies.length > 1 && <Slider label="Exploded view" value={spread} step={0.02} show={(value) => `${Math.round(value * 100)}%`} onChange={setSpread} />}
          <div className="flex gap-2">
            <Button primary className="flex-1 px-2! py-1.5! text-sm whitespace-nowrap" disabled={busy !== null || problem !== null || bodies.length === 0} onClick={() => void toWorkspace().then((done) => done && go('studio'))}>
              {there ? 'Update in workspace' : 'Place in workspace'}
            </Button>
            <select
              aria-label="Save as a file"
              value=""
              disabled={busy !== null || problem !== null || bodies.length === 0}
              onChange={(event) => void exportAs(event.target.value as CadFile)}
              className="field w-24 shrink-0 px-1.5! py-1.5! text-sm disabled:opacity-40"
            >
              <option value="" disabled>
                Save as
              </option>
              {(Object.keys(CAD_FILES) as CadFile[]).map((kind) => (
                <option key={kind} value={kind}>
                  {CAD_FILES[kind]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>}
    </div>
  )
}

/** Exact CAD designs, built by JAY's own engine in the background. */
export function CadView(): React.JSX.Element {
  const design = useCad(currentOf)
  return (
    <DropZone hint="Drop a STEP file to open it as a design" className="h-full">
      {design ? <Workbench key={design.id} design={design} /> : <DesignList />}
    </DropZone>
  )
}
