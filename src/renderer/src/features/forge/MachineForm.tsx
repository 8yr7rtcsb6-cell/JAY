import { useEffect, useState } from 'react'
import { LINK_INFO, LINKS, MACHINE_KINDS, type LinkId, type Machine, type MachineDraft, type MachineKind, type SlicerPrinter } from '@shared/forge'
import { Button } from '@/components/Button'
import { NumberField } from '@/components/NumberField'
import { PlanNote } from '@/components/PlanNote'
import { useForge } from '@/stores/forge'
import { toolOf, useTools } from '@/stores/tools'
import { KIND_NAMES, newMachine, USUAL_SIZE } from './words'

const draftOf = ({ name, kind, link, size: [width, depth, height], address, user, fullPower, preset }: Machine): MachineDraft => ({
  name, kind, link, width, depth, height, address, user, fullPower, preset
})

/** OrcaSlicer's presets. Picking one also fills in the size. */
function PresetField({ value, onPick }: { value: string; onPick: (printer: SlicerPrinter | null) => void }): React.JSX.Element {
  const status = useTools((state) => toolOf(state.tools, 'orcaslicer')?.state)
  const look = useTools((state) => state.look)
  const ready = status === 'ready'
  const [printers, setPrinters] = useState<SlicerPrinter[] | null>(null)
  const [text, setText] = useState(value)
  useEffect(() => void look(), [look])
  useEffect(() => {
    if (ready) void window.jay.forge.printers().then((reply) => setPrinters(reply.ok ? reply.value : []))
  }, [ready])
  if (!ready) return <p className="text-sm text-mute">{status ? 'With OrcaSlicer installed, JAY can also make files for this printer.' : 'Looking for OrcaSlicer'}</p>
  return (
    <label className="block">
      OrcaSlicer preset
      <input
        list="slicer-printers"
        value={text}
        disabled={!printers}
        placeholder={printers ? 'Type your printer’s name' : 'Loading presets'}
        onChange={(event) => {
          const name = event.target.value
          setText(name)
          onPick(printers?.find((printer) => printer.name === name) ?? null)
        }}
        className="field mt-1"
      />
      <datalist id="slicer-printers">
        {printers?.map(({ name, vendor }) => (
          <option key={name} value={name}>
            {vendor}
          </option>
        ))}
      </datalist>
      <span className="text-sm text-mute">
        {text && printers && !printers.some(({ name }) => name === text) ? 'Pick one from the list.' : 'It decides how files for this printer are made.'}
      </span>
    </label>
  )
}

interface Props {
  /** Null adds a new one. */
  machine: Machine | null
  onDone: () => void
}

export function MachineForm({ machine, onDone }: Props): React.JSX.Element {
  const [draft, setDraft] = useState<MachineDraft>(() => (machine ? draftOf(machine) : newMachine('printer', 'octoprint', '')))
  const busy = useForge((state) => state.busy)
  const { run, show } = useForge.getState()
  const change = (next: Partial<MachineDraft>): void => setDraft((now) => ({ ...now, ...next }))
  const { kind, link } = draft
  const info = LINK_INFO[link]

  const pickKind = (next: MachineKind): void => {
    const fitting = LINKS.filter((id) => id !== 'simulated' && LINK_INFO[id].kinds.includes(next))
    const [width, depth, height] = USUAL_SIZE[next]
    change({ kind: next, link: fitting.includes(link) ? link : (fitting[0] ?? 'simulated'), width, depth, height, preset: '' })
  }
  const save = async (): Promise<void> => {
    const { address, user, preset, fullPower, ...rest } = draft
    const tidy: MachineDraft = {
      ...rest,
      name: rest.name.trim() || KIND_NAMES[kind],
      ...(kind === 'arm' ? { depth: rest.width, height: rest.width } : {}),
      ...(address?.trim() ? { address: address.trim() } : {}),
      ...(user?.trim() ? { user: user.trim() } : {}),
      ...(preset ? { preset } : {}),
      ...(kind === 'laser' && fullPower ? { fullPower } : {})
    }
    const saved = await run('Saving', machine ? window.jay.forge.change(machine.id, tidy) : window.jay.forge.add(tidy))
    if (!saved) return
    if (!machine) show({ machine: useForge.getState().data?.machines.at(-1)?.id ?? null })
    onDone()
  }
  const number = (label: string, field: 'width' | 'depth' | 'height' | 'fullPower', value: number): React.JSX.Element => (
    <label className="block text-sm">
      <span className="text-mute">{label}</span>
      <NumberField label={label} value={value} min={field === 'fullPower' ? 1 : 10} onCommit={(next) => change({ [field]: next })} />
    </label>
  )

  return (
    <form
      aria-label={machine ? `Settings of ${machine.name}` : 'Add a machine'}
      className="max-w-xl animate-enter space-y-4 rounded-xl border border-line bg-hull p-5"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {!machine && (
        <fieldset>
          <legend className="mb-1.5">Kind of machine</legend>
          <div className="flex flex-wrap gap-2">
            {MACHINE_KINDS.map((id) => (
              <Button key={id} aria-pressed={kind === id} onClick={() => pickKind(id)} className="py-1.5! text-sm aria-pressed:bg-cyan/15 aria-pressed:text-cyan">
                {KIND_NAMES[id]}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      {!machine && (
        <label className="block">
          Connection
          <select value={link} onChange={(event) => change({ link: event.target.value as LinkId })} className="field mt-1">
            {LINKS.filter((id) => LINK_INFO[id].kinds.includes(kind)).map((id) => (
              <option key={id} value={id}>
                {LINK_INFO[id].name}
              </option>
            ))}
          </select>
          <span className="text-sm text-mute">{info.about}.</span>
        </label>
      )}
      {!machine && link !== 'simulated' && <PlanNote feature="machines">Real machines belong to JAY Professional. Simulated ones don’t need it.</PlanNote>}
      <label className="block">
        Name
        <input value={draft.name} maxLength={60} placeholder={KIND_NAMES[kind]} onChange={(event) => change({ name: event.target.value })} className="field mt-1" />
      </label>
      {link !== 'simulated' && (
        <label className="block">
          Address
          <input value={draft.address ?? ''} maxLength={200} placeholder={info.example} onChange={(event) => change({ address: event.target.value })} className="field mt-1" />
          <span className="text-sm text-mute">
            On your own network.{machine?.secret ? ' If you change it, JAY forgets the key and the camera.' : ''}
          </span>
        </label>
      )}
      {link === 'prusalink' && (
        <label className="block">
          User name
          <input value={draft.user ?? ''} maxLength={60} placeholder="maker" onChange={(event) => change({ user: event.target.value })} className="field mt-1" />
        </label>
      )}
      {kind === 'printer' && (
        <PresetField
          value={draft.preset ?? ''}
          onPick={(printer) => {
            if (!printer) return change({ preset: '' })
            const [width, depth, height] = printer.size
            change({ preset: printer.name, width, depth, height })
          }}
        />
      )}
      <fieldset>
        <legend className="mb-1">{kind === 'arm' ? 'Reach in mm' : 'Work area in mm'}</legend>
        <div className="grid max-w-sm grid-cols-3 gap-2">
          {number(kind === 'arm' ? 'From the base' : 'Width', 'width', draft.width)}
          {kind !== 'arm' && number('Depth', 'depth', draft.depth)}
          {kind !== 'arm' && number('Height', 'height', draft.height)}
        </div>
      </fieldset>
      {kind === 'laser' && (
        <div className="max-w-40">
          {number('S value at full power', 'fullPower', draft.fullPower ?? (link === 'duet' ? 255 : 1000))}
        </div>
      )}
      <div className="flex gap-2">
        <Button primary type="submit" disabled={busy !== null}>
          {machine ? 'Save' : 'Add machine'}
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}
