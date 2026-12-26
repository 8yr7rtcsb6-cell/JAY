import { useEffect, useMemo, useState } from 'react'
import { checkJob, sizeText, type ForgeJob, type Machine } from '@shared/forge'
import { Button, ConfirmButton } from '@/components/Button'
import { Slider } from '@/components/Slider'
import { download } from '@/lib/download'
import { formatDuration } from '@/lib/time'
import { layerAt, placeByTime } from '@/lib/toolPath'
import { useForge } from '@/stores/forge'
import { PathCanvas } from './PathCanvas'
import { StartPanel } from './StartPanel'

const ORIGINS = { orcaslicer: 'OrcaSlicer', jay: 'JAY', opened: 'Opened by you' } as const
const round = (value: number): number => Math.round(value * 10) / 10

function factsOf(job: ForgeJob, machine: Machine): [string, string][] {
  const { facts } = job
  const { work } = facts
  const place = work ? sizeText([0, 1, 2].map((axis) => (work.max[axis] ?? 0) - (work.min[axis] ?? 0))) : 'Nothing'
  const working = { printer: 'Prints in', cnc: 'Cuts in', laser: 'Cuts in', arm: 'Carries within' }[machine.kind]
  return [
    ['Model', job.model ? sizeText(job.model) : 'Unknown, only the file is there'],
    [working, place],
    [machine.kind === 'arm' ? 'Arm reaches' : 'Machine', machine.kind === 'arm' ? `${machine.size[0]} mm` : sizeText(machine.size)],
    ...(machine.kind === 'arm' ? [] : ([['Material', job.material || 'Not given']] as [string, string][])),
    ...(job.settings ? ([['Settings', job.settings]] as [string, string][]) : []),
    ['Time', `${formatDuration(facts.seconds)}${facts.timeFrom === 'distance' ? ' at least, without speeding up and slowing down' : ''}`],
    ...(facts.layers > 0 && machine.kind === 'printer' ? ([['Layers', String(facts.layers)]] as [string, string][]) : []),
    ...(facts.filament > 0 ? ([['Filament', `${facts.filament.toFixed(2)} m`]] as [string, string][]) : []),
    ...(machine.kind === 'printer' ? ([['Heat', facts.nozzle || facts.bed ? `Nozzle ${facts.nozzle} °C, bed ${facts.bed} °C` : 'Not in this file']] as [string, string][]) : []),
    ...(machine.kind === 'laser' ? ([['Highest power', `${Math.round((facts.power / machine.fullPower) * 100)}%`]] as [string, string][]) : []),
    ...(machine.kind === 'cnc' ? ([['Spindle', `${facts.power} rpm`]] as [string, string][]) : []),
    ['Made by', ORIGINS[job.origin]]
  ]
}

/** Everything a person should look at before a file goes to a machine. */
export function JobView({ job, machine }: { job: ForgeJob; machine: Machine }): React.JSX.Element {
  const path = useForge((state) => (state.path?.job === job.id ? state.path.path : null))
  const busy = useForge((state) => state.busy)
  const { loadPath, show, ask, run } = useForge.getState()
  const [share, setShare] = useState(1)
  useEffect(() => void loadPath(job.id), [job.id, loadPath])

  const place = useMemo(() => (path ? placeByTime(path, share) : { index: 0, part: 0 }), [path, share])
  const findings = checkJob(job, machine)
  const blocked = findings.some(({ level }) => level === 'stop')
  const height = path?.points[place.index * 3 + 2] ?? 0

  const save = async (): Promise<void> => {
    const file = await ask('Checking the file', window.jay.forge.file(job.id))
    if (file) download(new Blob([file], { type: 'text/plain' }), `${job.name}.gcode`)
  }
  const remove = async (): Promise<void> => {
    if (await run('Deleting', window.jay.forge.removeJob(job.id))) show({ job: null })
  }

  return (
    <div className="animate-enter space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button className="py-1.5! text-sm" onClick={() => show({ job: null })}>
          Back
        </Button>
        <h3 className="mr-auto min-w-0 truncate font-wide text-lg font-semibold">{job.name}</h3>
        <Button className="py-1.5! text-sm" disabled={busy !== null} onClick={() => void save()}>
          Save file
        </Button>
        <ConfirmButton label="Delete" target={job.name} onConfirm={() => void remove()} />
      </div>
      <PathCanvas machine={machine} path={path} place={place} className="h-[clamp(240px,42vh,460px)]" />
      <Slider
        label={path ? 'Preview' : 'Reading the file'}
        value={share}
        step={0.001}
        show={(value) =>
          [
            formatDuration(value * job.facts.seconds),
            ...(path && path.layers.length > 0 ? [`layer ${layerAt(path, place.index)} of ${path.layers.length}`] : []),
            `${round(height)} mm`
          ].join(', ')
        }
        onChange={setShare}
      />
      {findings.length > 0 && (
        <ul aria-label="Checks" className="space-y-1.5">
          {findings.map(({ level, text }) => (
            <li key={text} className={level === 'stop' ? 'text-amber' : 'text-mute'}>
              {level === 'stop' ? 'JAY won’t start this: ' : 'Look at this: '}
              {text}
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 select-text">
        {factsOf(job, machine).map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-mute">{name}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <StartPanel key={job.id} machine={machine} job={job.id} blocked={blocked} />
    </div>
  )
}
