import { useEffect, useMemo, useRef, useState } from 'react'
import { TOOL_INFO } from '@shared/engineering'
import {
  PLASTICS, PLATE_NAMES, PLATES, SHEETS, sizeText, STOCKS, type Machine, type Recipe, type RecipeOf, type SlicerChoices
} from '@shared/forge'
import { Button } from '@/components/Button'
import { NumberField } from '@/components/NumberField'
import { Switch } from '@/components/Switch'
import { useAssets } from '@/stores/assets'
import { useForge } from '@/stores/forge'
import { useProjects } from '@/stores/projects'
import { useStudio } from '@/stores/studio'
import { toolOf, useTools } from '@/stores/tools'
import { useUi } from '@/stores/ui'
import { exportModel, measure } from './export'
import { JobList } from './MachineView'

/** Careful values to begin with. The right ones depend on the tool and the material at hand. */
const START: { [K in Recipe['make']]: RecipeOf<K> } = {
  slice: { make: 'slice', quality: '', material: '', plate: 'Textured PEI Plate', infill: 15, supports: false },
  layers: { make: 'layers', material: 'PLA', layer: 0.2, infill: 20 },
  laser: { make: 'laser', material: 'Plywood', thickness: 3, power: 60, speed: 300, passes: 1, at: 0.5 },
  mill: { make: 'mill', material: 'Softwood', tool: 6, tip: 'flat', down: 1.5, over: 0.4, feed: 800, plunge: 250, spindle: 12_000, leave: 0.5 },
  carry: { make: 'carry', fromX: 400, fromY: -200, toX: 400, toY: 200, lift: 150, speed: 250 }
}

interface Entry {
  label: string
  value: number
  min?: number
  onChange: (value: number) => void
}
const Amount = ({ label, value, min, onChange }: Entry): React.JSX.Element => (
  <label className="block text-sm">
    <span className="text-mute">{label}</span>
    <NumberField label={label} value={value} min={min} onCommit={onChange} />
  </label>
)
interface ChoiceProps<T extends string> {
  label: string
  value: T
  options: readonly T[]
  names?: Record<T, string>
  onChange: (value: T) => void
}
const Choice = <T extends string>({ label, value, options, names, onChange }: ChoiceProps<T>): React.JSX.Element => (
  <label className="block text-sm">
    <span className="text-mute">{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value as T)} className="field py-1!">
      {options.map((option) => (
        <option key={option} value={option}>
          {names?.[option] ?? option}
        </option>
      ))}
    </select>
  </label>
)

interface FormProps<K extends Recipe['make']> {
  recipe: RecipeOf<K>
  change: (next: Partial<RecipeOf<K>>) => void
}
const GRID = 'grid grid-cols-2 gap-3 @xl:grid-cols-3'

function LayersForm({ recipe, change }: FormProps<'layers'>): React.JSX.Element {
  return (
    <div className={GRID}>
      <Choice label="Material" value={recipe.material} options={PLASTICS} onChange={(material) => change({ material })} />
      <Amount label="Layer height (mm)" value={recipe.layer} min={0.1} onChange={(layer) => change({ layer })} />
      <Amount label="Infill (%)" value={recipe.infill} min={0} onChange={(infill) => change({ infill })} />
    </div>
  )
}

function LaserForm({ recipe, change }: FormProps<'laser'>): React.JSX.Element {
  return (
    <>
      <div className={GRID}>
        <Choice label="Material" value={recipe.material} options={SHEETS} onChange={(material) => change({ material })} />
        <Amount label="Thickness (mm)" value={recipe.thickness} min={0.1} onChange={(thickness) => change({ thickness })} />
        <Amount label="Power (%)" value={recipe.power} min={1} onChange={(power) => change({ power })} />
        <Amount label="Speed (mm/min)" value={recipe.speed} min={10} onChange={(speed) => change({ speed })} />
        <Amount label="Passes" value={recipe.passes} min={1} onChange={(passes) => change({ passes })} />
        <Amount label="Outline at height (%)" value={recipe.at * 100} min={1} onChange={(at) => change({ at: at / 100 })} />
      </div>
      <p className="text-sm text-mute">It cuts the outline that the model has at this height. Never cut PVC or vinyl, because they give off poisonous chlorine gas.</p>
    </>
  )
}

function MillForm({ recipe, change }: FormProps<'mill'>): React.JSX.Element {
  return (
    <>
      <div className={GRID}>
        <Choice label="Material" value={recipe.material} options={STOCKS} onChange={(material) => change({ material })} />
        <Amount label="Tool diameter (mm)" value={recipe.tool} min={0.5} onChange={(tool) => change({ tool })} />
        <Choice label="Tip" value={recipe.tip} options={['flat', 'ball']} names={{ flat: 'Flat', ball: 'Ball' }} onChange={(tip) => change({ tip })} />
        <Amount label="Depth per pass (mm)" value={recipe.down} min={0.05} onChange={(down) => change({ down })} />
        <Amount label="Width per row (% of tool)" value={recipe.over * 100} min={5} onChange={(over) => change({ over: over / 100 })} />
        <Amount label="Feed (mm/min)" value={recipe.feed} min={10} onChange={(feed) => change({ feed })} />
        <Amount label="Plunge (mm/min)" value={recipe.plunge} min={5} onChange={(plunge) => change({ plunge })} />
        <Amount label="Spindle (rpm)" value={recipe.spindle} min={100} onChange={(spindle) => change({ spindle })} />
        <Amount label="Leave at the bottom (mm)" value={recipe.leave} min={0} onChange={(leave) => change({ leave })} />
      </div>
      <p className="text-sm text-mute">It carves everything the tool can reach from above. Zero is the front left corner of the cut, on top of the material.</p>
    </>
  )
}

function CarryForm({ recipe, change }: FormProps<'carry'>): React.JSX.Element {
  return (
    <>
      <div className={GRID}>
        <Amount label="From X (mm)" value={recipe.fromX} onChange={(fromX) => change({ fromX })} />
        <Amount label="From Y (mm)" value={recipe.fromY} onChange={(fromY) => change({ fromY })} />
        <Amount label="Lift (mm)" value={recipe.lift} min={10} onChange={(lift) => change({ lift })} />
        <Amount label="To X (mm)" value={recipe.toX} onChange={(toX) => change({ toX })} />
        <Amount label="To Y (mm)" value={recipe.toY} onChange={(toY) => change({ toY })} />
        <Amount label="Speed (mm/s)" value={recipe.speed} min={10} onChange={(speed) => change({ speed })} />
      </div>
      <p className="text-sm text-mute">Places are measured from the arm’s base.</p>
    </>
  )
}

function SliceForm({ recipe, change, machine }: FormProps<'slice'> & { machine: Machine }): React.JSX.Element {
  const [choices, setChoices] = useState<SlicerChoices | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    let old = false
    void window.jay.forge.choices(machine.preset).then((reply) => {
      if (old) return
      if (!reply.ok) return setProblem(reply.message)
      setChoices(reply.value)
      change({ quality: reply.value.quality, material: reply.value.material })
    })
    return () => {
      old = true
    }
  }, [machine.preset])
  if (problem) return <p className="text-amber">{problem}</p>
  if (!choices) return <p className="text-mute">Loading OrcaSlicer’s presets</p>
  return (
    <>
      <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
        <Choice label="Quality" value={recipe.quality} options={choices.qualities} onChange={(quality) => change({ quality })} />
        <Choice label="Material" value={recipe.material} options={choices.materials} onChange={(material) => change({ material })} />
        <Choice label="Plate on the printer" value={recipe.plate} options={PLATES} names={PLATE_NAMES} onChange={(plate) => change({ plate })} />
        <Amount label="Infill (%)" value={recipe.infill} min={0} onChange={(infill) => change({ infill })} />
      </div>
      <Switch label="Supports" hint="For parts that hang in the air" checked={recipe.supports} onChange={(supports) => change({ supports })} />
    </>
  )
}

function NeedsSlicer({ machine }: { machine: Machine }): React.JSX.Element | null {
  const { tools, looking, look, choose } = useTools()
  const show = useForge((state) => state.show)
  const status = toolOf(tools, 'orcaslicer')
  if (!status) return <p className="text-mute">Looking for OrcaSlicer</p>
  if (status.state === 'ready') {
    if (machine.preset) return null
    return (
      <div className="space-y-3">
        <p className="text-mute">Pick this printer’s OrcaSlicer preset in its settings first.</p>
        <Button onClick={() => show({ tab: 'machines', machine: machine.id, job: null })}>Open {machine.name}</Button>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <p className="text-mute">
        {status.state === 'missing'
          ? 'Files for real printers are made by OrcaSlicer, which is free and open source. JAY runs it on this computer without opening its window.'
          : `OrcaSlicer is at ${status.path}, but a test job failed. A newer version may help.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <a href={TOOL_INFO.orcaslicer.site} target="_blank" rel="noreferrer" className="rounded-lg bg-cyan px-3.5 py-2 font-medium text-abyss transition hover:bg-ink">
          Get OrcaSlicer
        </a>
        <Button disabled={looking} onClick={() => void look(true)}>
          {looking ? 'Looking' : 'Look again'}
        </Button>
        <Button disabled={looking} onClick={() => void choose('orcaslicer')}>
          Choose program
        </Button>
      </div>
    </div>
  )
}

function OpenFile({ machine }: { machine: Machine }): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useForge((state) => state.busy)
  const { run, show } = useForge.getState()
  const open = async (file: File): Promise<void> => {
    if (await run('Checking the file', file.arrayBuffer().then((data) => window.jay.forge.open(machine.id, file.name, new Uint8Array(data))))) {
      show({ job: useForge.getState().data?.jobs[0]?.id ?? null })
    }
  }
  return (
    <>
      <Button disabled={busy !== null} onClick={() => inputRef.current?.click()}>
        Open a G-code file
      </Button>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept=".gcode,.gco,.g,.nc,.ngc,.cnc,.tap"
        aria-label="G-code file"
        onChange={(event) => {
          const [file] = event.target.files ?? []
          if (file) void open(file)
          event.target.value = ''
        }}
      />
    </>
  )
}

/** Turns the open project into a file for one machine. */
export function PrepareView(): React.JSX.Element {
  const data = useForge((state) => state.data)
  const machines = data?.machines.filter(({ link }) => link !== 'robot') ?? []
  const chosen = useForge((state) => state.machine)
  const machine = machines.find(({ id }) => id === chosen) ?? machines[0]
  const busy = useForge((state) => state.busy)
  const { run, show, ask } = useForge.getState()
  const go = useUi((state) => state.go)
  const look = useTools((state) => state.look)
  const slicer = useTools((state) => toolOf(state.tools, 'orcaslicer')?.state === 'ready')
  const objects = useStudio((state) => state.objects)
  const opened = useAssets((state) => state.opened)
  const projectName = useProjects(({ projects, currentId }) => projects.find(({ id }) => id === currentId)?.name ?? 'Model')
  const stats = useMemo(() => measure(objects), [objects, opened])
  const [recipes, setRecipes] = useState(START)
  const [simple, setSimple] = useState(true)
  useEffect(() => void look(), [look])

  if (!machine) {
    return (
      <div className="py-12 text-center">
        <p className="text-mute">Files are made for one machine, so add that first.</p>
        <Button primary className="mt-4" onClick={() => show({ tab: 'machines', machine: null })}>
          Add a machine
        </Button>
      </div>
    )
  }

  const simulated = machine.link === 'simulated'
  const make: Recipe['make'] =
    machine.kind === 'printer' ? (simulated && (simple || !slicer) ? 'layers' : 'slice') : ({ cnc: 'mill', laser: 'laser', arm: 'carry' } as const)[machine.kind]
  const change =
    <K extends Recipe['make']>(key: K) =>
    (next: Partial<RecipeOf<K>>): void =>
      setRecipes((now) => ({ ...now, [key]: { ...now[key], ...next } }))
  const canSlice = make !== 'slice' || (slicer && machine.preset !== '' && recipes.slice.quality !== '')
  const jobs = data?.jobs.filter((job) => job.machine === machine.id) ?? []

  const prepare = async (): Promise<void> => {
    const model = await exportModel(objects, 'stl')
      .then(async (file) => ({ ok: true as const, value: new Uint8Array(await file.arrayBuffer()) }))
      .catch((error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : 'The model couldn’t be read.' }))
    const stl = await ask('Reading the model', Promise.resolve(model))
    if (!stl) return
    const words = make === 'slice' ? 'OrcaSlicer is slicing' : 'Making the file'
    if (await run(words, window.jay.forge.prepare({ machine: machine.id, name: projectName, recipe: recipes[make], stl }))) {
      show({ job: useForge.getState().data?.jobs[0]?.id ?? null })
    }
  }

  return (
    <div className="max-w-3xl animate-enter space-y-6">
      <label className="block">
        Machine
        <select value={machine.id} onChange={(event) => show({ machine: event.target.value })} className="field mt-1">
          {machines.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <section aria-label="Model">
        <h3 className="font-medium">{projectName}</h3>
        {stats.shapes === 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <p className="text-mute">The open project is empty.</p>
            <Button className="py-1.5! text-sm" onClick={() => go('studio')}>
              Open Studio
            </Button>
          </div>
        ) : (
          <p className="text-mute tabular-nums">
            {sizeText(stats.size)}, {stats.shapes} {stats.shapes === 1 ? 'shape' : 'shapes'}.{' '}
            {machine.kind === 'arm' ? `The arm reaches ${machine.size[0]} mm.` : `The machine has ${sizeText(machine.size)}.`}
          </p>
        )}
      </section>
      <section aria-label="Settings" className="space-y-3">
        {machine.kind === 'printer' && simulated && slicer && (
          <Choice
            label="Made by"
            value={simple ? 'jay' : 'orca'}
            options={['jay', 'orca']}
            names={{ jay: 'JAY, simple layers to watch', orca: 'OrcaSlicer, as for a real printer' }}
            onChange={(value) => setSimple(value === 'jay')}
          />
        )}
        {make === 'layers' && <LayersForm recipe={recipes.layers} change={change('layers')} />}
        {make === 'laser' && <LaserForm recipe={recipes.laser} change={change('laser')} />}
        {make === 'mill' && <MillForm recipe={recipes.mill} change={change('mill')} />}
        {make === 'carry' && <CarryForm recipe={recipes.carry} change={change('carry')} />}
        {make === 'slice' && (
          <>
            <NeedsSlicer machine={machine} />
            {slicer && machine.preset && <SliceForm key={machine.preset} recipe={recipes.slice} change={change('slice')} machine={machine} />}
          </>
        )}
        {(make === 'laser' || make === 'mill') && (
          <p className="text-sm text-mute">These values are only a start. Use what the makers of your tool and material say, and test on a scrap piece.</p>
        )}
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button primary disabled={busy !== null || stats.shapes === 0 || !canSlice} onClick={() => void prepare()}>
          Make the file
        </Button>
        {busy === 'OrcaSlicer is slicing' && <Button onClick={() => void window.jay.forge.cancelPrepare()}>Cancel</Button>}
        {machine.kind !== 'arm' && <OpenFile machine={machine} />}
      </div>
      {jobs.length > 0 && (
        <section aria-label="Files for this machine" className="space-y-3">
          <h3 className="font-medium">Files for {machine.name}</h3>
          <JobList jobs={jobs} />
        </section>
      )}
    </div>
  )
}
