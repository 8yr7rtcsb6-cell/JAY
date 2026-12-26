import { useCallback, useEffect, useRef, useState } from 'react'
import { shortcutOf, useKeyLabels } from '@/lib/keys'
import { IconButton } from '@/components/IconButton'
import { useShortcuts } from '@/features/stage/shortcuts'
import { Toolbar } from '@/features/stage/Toolbar'
import type { ViewHandle } from '@/features/stage/ViewControls'
import { rootOf } from '@/lib/physics/plan'
import { FRAME_RATE } from '@/lib/physics/types'
import { useAssets } from '@/stores/assets'
import { usePhysics, type PhysicsTab } from '@/stores/physics'
import { useProjects } from '@/stores/projects'
import { useStudio } from '@/stores/studio'
import { EXAMPLES } from './examples'
import { Graph } from './Graph'
import { Honesty } from './Honesty'
import { LinksTab } from './LinksTab'
import { ObjectTab } from './ObjectTab'
import { PhysicsCanvas } from './PhysicsCanvas'
import { Timeline } from './Timeline'
import { Transport } from './Transport'
import { WorldTab } from './WorldTab'

const TABS: { id: PhysicsTab; label: string }[] = [
  { id: 'object', label: 'Object' },
  { id: 'links', label: 'Links' },
  { id: 'world', label: 'World' }
]

/** Things move away from where they start, so the view is a little wider than in Studio. */
const ROOM = 1.05
/** The panel and the gap beside it, in pixels. */
const PANEL_WIDTH = 268

/** Fields and buttons use these keys themselves. */
const usesKeys = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.closest('input, select, textarea, button, dialog, a, [contenteditable]') !== null

/** The keys for playing and stepping work anywhere on the stage. */
function useTransportKeys(stageRef: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const { target } = event
      const onStage = target instanceof Node && stageRef.current?.contains(target)
      if ((!onStage && target !== document.body) || usesKeys(target)) return
      const { playing, time, play, pause, seek } = usePhysics.getState()
      const onRuler = target instanceof HTMLElement && target.role === 'slider'
      const shortcut = shortcutOf(event)
      if (onRuler && event.key === 'ArrowLeft') seek(time - 0.1)
      else if (onRuler && event.key === 'ArrowRight') seek(time + 0.1)
      else if (shortcut === 'play') (playing ? pause : play)()
      else if (shortcut === 'toStart') seek(0)
      else if (shortcut === 'toEnd') seek(Infinity)
      else if (shortcut === 'stepBack') seek(time - 1 / FRAME_RATE)
      else if (shortcut === 'stepOn') seek(time + 1 / FRAME_RATE)
      else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [stageRef])
}

function openExample(id: string): void {
  const example = EXAMPLES.find((entry) => entry.id === id)
  if (!example) return
  useProjects.getState().createWith(example.name, example.about, example.make())
  usePhysics.getState().set({ tab: 'object', linkId: null, measure: example.measure ?? 'speed' })
}

function ExamplePicker({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  return (
    <select
      aria-label="Open an example"
      title="Each opens as a new project"
      value=""
      onChange={(event) => {
        openExample(event.target.value)
        onOpen()
      }}
      className="h-9 w-26 rounded-lg bg-transparent px-2 text-sm text-mute transition hover:bg-raised hover:text-ink [&>option]:bg-hull"
    >
      <option value="" disabled>
        Examples
      </option>
      {EXAMPLES.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}

function Empty({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center overflow-y-auto p-6 pt-32">
      <div className="pointer-events-auto w-full max-w-lg animate-enter">
        <h2 className="font-wide text-xl font-semibold">Set something in motion</h2>
        <p className="mt-1.5 text-mute">Open an example to look around in, or build something in Studio and come back. This project is empty.</p>
        <ul className="mt-4 grid grid-cols-2 gap-2">
          {EXAMPLES.map(({ id, name }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => {
                  openExample(id)
                  onOpen()
                }}
                className="glass w-full px-3 py-2 text-left transition hover:bg-raised"
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** What went wrong or was left out, in words. */
function Notes(): React.JSX.Element | null {
  const notes = usePhysics((state) => state.notes)
  const problem = usePhysics((state) => state.problem)
  const summary = usePhysics((state) => state.recording?.summary)
  const bodies = usePhysics((state) => state.recording?.plan.bodies)
  const nameOf = (index: number): string => bodies?.[index]?.name ?? 'the ground'
  const overlaps = summary?.overlaps ?? []
  const [first] = overlaps
  const all = [
    ...(problem ? [problem] : []),
    ...(summary?.problem ? [summary.problem] : []),
    ...(first ? [`${nameOf(first[1])} and ${nameOf(first[0])} are inside each other at the start${overlaps.length > 1 ? `, and so are ${overlaps.length - 1} more pairs` : ''}. They get pushed apart, which isn’t realistic.`] : []),
    ...new Set(notes.map(({ text }) => text))
  ]
  if (all.length === 0) return null
  return (
    <ul role="status" className="glass max-h-24 w-fit max-w-md space-y-1 overflow-y-auto px-3 py-2 text-sm text-amber">
      {all.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  )
}

/** What the project is about, which for an example says what to look for. */
function About(): React.JSX.Element | null {
  const project = useProjects((state) => state.projects.find(({ id }) => id === state.currentId))
  const time = usePhysics((state) => state.time)
  if (!project?.about || time > 0) return null
  return (
    <p className="glass w-fit max-w-md px-3 py-2 text-sm">
      <span className="font-medium">{project.name}</span> <span className="text-mute">{project.about}</span>
    </p>
  )
}

export function PhysicsView(): React.JSX.Element {
  const withKeys = useKeyLabels()
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<Pick<ViewHandle, 'frame'>>(null)
  const [panel, setPanel] = useState(true)
  const [arriving, setArriving] = useState(0)
  const tab = usePhysics((state) => state.tab)
  const graph = usePhysics((state) => state.graph)
  const bodies = usePhysics((state) => state.recording?.plan.bodies)
  const editable = usePhysics((state) => state.time === 0 && !state.playing)
  const objects = useStudio((state) => state.objects)
  const selectedIds = useStudio((state) => state.selectedIds)
  const loose = useStudio((state) => state.physics.loose)
  const opened = useAssets((state) => state.opened)
  const frame = useCallback((): void => canvasRef.current?.frame(ROOM), [])
  const { watch, set, seek } = usePhysics.getState()
  useShortcuts(stageRef, { active: true, editable, frame })
  useTransportKeys(stageRef)
  useEffect(watch, [watch])
  // An imported model only has a shape once it is open.
  useEffect(() => {
    for (const { source } of objects) if (source && !opened[source.asset]) void useAssets.getState().ensure(source.asset)
  }, [objects, opened])
  // The new scene is drawn first, then it can be fitted into the view.
  useEffect(() => {
    if (arriving === 0) return
    const waiting = requestAnimationFrame(() => requestAnimationFrame(frame))
    return () => cancelAnimationFrame(waiting)
  }, [arriving, frame])

  const root = selectedIds[0] ? rootOf(objects, loose, selectedIds[0]) : null
  const picked = bodies?.findIndex(({ id }) => id === root) ?? -1
  const shownBody = picked >= 0 ? picked : Math.max(0, bodies?.findIndex(({ motion }) => motion !== 'still') ?? 0)
  const empty = objects.length === 0
  const onOpen = (): void => setArriving(arriving + 1)

  return (
    <div ref={stageRef} className="relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-[radial-gradient(circle_at_50%_38%,var(--color-raised),var(--color-abyss)_78%)]">
      <div className="relative min-h-0 flex-1">
        <PhysicsCanvas ref={canvasRef} covered={panel && !empty ? PANEL_WIDTH : 0} />
        {empty && <Empty onOpen={onOpen} />}
        <div className="pointer-events-none absolute inset-3 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2 *:pointer-events-auto">
            {editable ? (
              <Toolbar onFrame={frame} />
            ) : (
              <div className="glass flex items-center gap-1 p-1 text-sm">
                <button type="button" title="Objects can be moved at the start only" onClick={() => seek(0)} className="h-9 rounded-lg bg-raised px-3 transition hover:bg-line">
                  Back to the start to edit
                </button>
                <IconButton icon="frame" label={withKeys('Fit in view', 'frame')} onClick={frame} />
              </div>
            )}
            <div className="glass flex shrink-0 items-center p-1">
              <ExamplePicker onOpen={onOpen} />
              <IconButton icon="panel" label={panel ? 'Hide the panel' : 'Show the panel'} pressed={panel} onClick={() => setPanel(!panel)} />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-start justify-between gap-2">
            <div className="flex h-full min-w-0 flex-col items-start justify-between gap-2 *:pointer-events-auto">
              <div className="space-y-2">
                <Honesty />
                <Notes />
              </div>
              {!empty && <About />}
            </div>
            {panel && !empty && (
              <aside aria-label="Physics settings" className="glass pointer-events-auto flex max-h-full w-64 shrink-0 animate-enter flex-col">
                <div role="tablist" aria-label="Physics settings" className="flex shrink-0 gap-1 border-b border-line p-1">
                  {TABS.map(({ id, label }) => (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => set({ tab: id })} className="flex-1 rounded-lg py-1.5 text-sm text-mute transition hover:text-ink aria-selected:bg-raised aria-selected:text-cyan">
                      {label}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" aria-label={TABS.find(({ id }) => id === tab)?.label} className="relative min-h-0 overflow-y-auto">
                  {tab === 'object' && <ObjectTab />}
                  {tab === 'links' && <LinksTab />}
                  {tab === 'world' && <WorldTab />}
                </div>
              </aside>
            )}
          </div>
        </div>
      </div>
      {!empty && (
        <section aria-label="Run" className="shrink-0 space-y-2 border-t border-line bg-hull px-3 pt-1.5 pb-3">
          <Transport />
          {graph && bodies && bodies.length > 0 && <Graph body={shownBody} />}
          <Timeline />
        </section>
      )}
    </div>
  )
}
