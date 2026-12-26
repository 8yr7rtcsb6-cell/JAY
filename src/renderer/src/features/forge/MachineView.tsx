import { useEffect, useMemo, useState } from 'react'
import { isRobotProgram, LINK_INFO, PACES, type ForgeJob, type Machine, type MachineStatus } from '@shared/forge'
import { Button, ConfirmButton } from '@/components/Button'
import { formatDuration, formatWhen } from '@/lib/time'
import { layerAt, placeByFile, placeByTime, workingOn } from '@/lib/toolPath'
import { useForge } from '@/stores/forge'
import { CameraFeed } from './CameraFeed'
import { MachineForm } from './MachineForm'
import { PathCanvas } from './PathCanvas'
import { StartPanel } from './StartPanel'
import { EVENT_NAMES, KIND_NAMES, STATE_NAMES } from './words'

const PACE_NAMES: Record<number, string> = { 1: 'Real time', 10: '10×', 60: '60×', 600: '600×' }

/** How far the job is right now. A simulation goes on between two answers, so this does too. */
function useProgress(status: MachineStatus | undefined): number | null {
  const seenAt = useForge((state) => state.seenAt)
  const [now, setNow] = useState(() => performance.now())
  const pace = status?.state === 'running' ? (status.simulation?.pace ?? 0) : 0
  useEffect(() => {
    if (!pace) return
    const timer = setInterval(() => setNow(performance.now()), 100)
    return () => clearInterval(timer)
  }, [pace])
  const { progress = null, elapsed = null, left = null } = status?.work ?? {}
  if (progress === null || !pace || elapsed === null || left === null) return progress
  return Math.min(1, progress + (Math.max(0, now - seenAt) / 1000) * (pace / Math.max(1, elapsed + left)))
}

function Work({ machine, status }: { machine: Machine; status: MachineStatus | undefined }): React.JSX.Element {
  const jobs = useForge((state) => state.data?.jobs ?? [])
  const busy = useForge((state) => state.busy)
  const { run, loadPath } = useForge.getState()
  const job = status && workingOn(jobs, machine, status)
  const path = useForge((state) => (job && state.path?.job === job.id ? state.path.path : null))
  const progress = useProgress(status)
  useEffect(() => {
    if (job) void loadPath(job.id)
  }, [job?.id, loadPath])
  const simulated = machine.link === 'simulated'
  const place = useMemo(
    () => (path && progress !== null ? (simulated ? placeByTime : placeByFile)(path, progress) : { index: 0, part: 0 }),
    [path, progress, simulated]
  )
  const act = (action: 'pause' | 'resume' | 'stop', words: string): void => void run(words, window.jay.forge.act(machine.id, action))
  const { state = 'offline', message = '', work = null, temperatures = [] } = status ?? {}

  return (
    <section aria-label="Work" className="space-y-3">
      <p role="status" className={state === 'fault' || state === 'attention' ? 'text-amber' : 'text-mute'}>
        <span className="font-medium text-ink">{STATE_NAMES[state]}</span>
        {message && `. ${message}`}
      </p>
      {(simulated || job) && <PathCanvas machine={machine} path={path} place={place} className="h-[clamp(200px,36vh,400px)]" />}
      {work && (
        <div>
          <p className="flex justify-between gap-4">
            <span className="truncate">{job?.name ?? work.name}</span>
            <span className="shrink-0 text-mute tabular-nums">
              {[
                ...(progress === null ? [] : [`${Math.floor(progress * 100)}%`]),
                ...(path && path.layers.length > 0 ? [`layer ${layerAt(path, place.index)} of ${path.layers.length}`] : []),
                ...(work.left === null ? [] : [`${formatDuration(work.left)} left`])
              ].join(', ')}
            </span>
          </p>
          {progress !== null && (
            <div role="progressbar" aria-label="Progress" aria-valuenow={Math.floor(progress * 100)} className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
              <div className="h-full bg-cyan" style={{ width: `${progress * 100}%` }} />
            </div>
          )}
        </div>
      )}
      {temperatures.length > 0 && (
        <p className="flex flex-wrap gap-x-6 text-mute tabular-nums">
          {temperatures.map(({ name, now, target }) => (
            <span key={name}>
              {name} <span className="text-ink">{Math.round(now)} °C</span>
              {target > 0 && ` of ${Math.round(target)}`}
            </span>
          ))}
        </p>
      )}
      {work && (
        <div className="flex flex-wrap items-center gap-2">
          {state === 'running' && <Button onClick={() => act('pause', 'Pausing')}>Pause</Button>}
          {state === 'paused' && (
            <Button disabled={busy !== null} onClick={() => act('resume', simulated ? 'Going on' : 'Waiting for your answer in the dialog')}>
              {simulated ? 'Go on' : 'Go on…'}
            </Button>
          )}
          <ConfirmButton label="Stop" target={work.name || machine.name} onConfirm={() => act('stop', 'Stopping')} />
          {!simulated && (
            <p className="min-w-48 flex-1 text-sm text-amber">These go through the network and aren’t an emergency stop. In danger, use the one on the machine.</p>
          )}
        </div>
      )}
    </section>
  )
}

function Simulation({ machine, status }: { machine: Machine; status: MachineStatus | undefined }): React.JSX.Element | null {
  const { ask, run, watch } = useForge.getState()
  if (!status?.simulation) return null
  const { pace, stopped } = status.simulation
  return (
    <section aria-label="Simulation" className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Speed" className="flex rounded-xl border border-line p-1">
        {PACES.map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={pace === entry}
            onClick={() => void ask('Changing the speed', window.jay.forge.setPace(machine.id, entry)).then(watch)}
            className="rounded-lg px-2.5 py-1 text-sm text-mute transition hover:text-ink aria-pressed:bg-raised aria-pressed:text-cyan"
          >
            {PACE_NAMES[entry]}
          </button>
        ))}
      </div>
      <Button className="py-1.5! text-sm" onClick={() => void run('One moment', window.jay.forge.act(machine.id, stopped ? 'release' : 'press'))}>
        {stopped ? 'Release the simulated emergency stop' : 'Press the simulated emergency stop'}
      </Button>
    </section>
  )
}

function Access({ machine }: { machine: Machine }): React.JSX.Element | null {
  const busy = useForge((state) => state.busy)
  const { run } = useForge.getState()
  const { secret, name } = LINK_INFO[machine.link]
  const [asking, setAsking] = useState(false)
  useEffect(() => () => void window.jay.forge.cancelAsk(), [machine.id])
  if (secret === 'none') return null
  const word = secret === 'key' ? 'key' : 'password'
  const ask = async (): Promise<void> => {
    setAsking(true)
    await run('Waiting for a yes in OctoPrint', window.jay.forge.ask(machine.id), 'Connected.')
    setAsking(false)
  }
  return (
    <section aria-label="Access" className="space-y-2">
      <h4 className="font-medium">Access</h4>
      <p className="text-sm text-mute">
        {machine.secret
          ? `JAY has a ${word} for this machine and sends it nowhere else.`
          : asking
            ? 'Open OctoPrint in your browser and allow JAY there.'
            : `${secret === 'optional' ? `If ${name} asks for a ${word}, copy` : `Copy the ${word}`}${secret === 'optional' ? ' it' : ' from the machine'} and press Paste ${word}. It is sent to this machine only.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {asking ? (
          <Button onClick={() => void window.jay.forge.cancelAsk()}>Stop waiting</Button>
        ) : (
          <>
            {machine.link === 'octoprint' && !machine.secret && (
              <Button disabled={busy !== null} onClick={() => void ask()}>
                Ask OctoPrint for access
              </Button>
            )}
            <Button disabled={busy !== null} title={`Copy the ${word} first`} onClick={() => void run('Trying it', window.jay.forge.connect(machine.id), 'Connected.')}>
              {machine.secret ? `Replace ${word}` : `Paste ${word}`}
            </Button>
            {machine.secret && <ConfirmButton label="Forget" target={`${word} of ${machine.name}`} onConfirm={() => void run('Forgetting', window.jay.forge.forget(machine.id))} />}
          </>
        )}
      </div>
    </section>
  )
}

function RobotProgram({ machine }: { machine: Machine }): React.JSX.Element {
  const [program, setProgram] = useState('')
  const fine = isRobotProgram(program.trim())
  return (
    <section aria-label="Program" className="space-y-3">
      <h4 className="font-medium">Program</h4>
      <p className="text-sm text-mute">
        JAY can start a program that is already on the robot. It can’t see what the program does, and it never writes one. The robot has to be in remote control.
      </p>
      <input aria-label="Name of the program" value={program} maxLength={120} placeholder="parts/sorting.urp" onChange={(event) => setProgram(event.target.value)} className="field max-w-md" />
      {fine && <StartPanel key={program} machine={machine} program={program.trim()} />}
    </section>
  )
}

export function JobList({ jobs }: { jobs: ForgeJob[] }): React.JSX.Element {
  const show = useForge((state) => state.show)
  return (
    <ul aria-label="Files" className="divide-y divide-line border-y border-line">
      {jobs.map((job) => (
        <li key={job.id}>
          <button type="button" onClick={() => show({ job: job.id })} className="flex w-full items-baseline justify-between gap-4 px-1 py-2.5 text-left transition-colors hover:text-cyan">
            <span className="truncate font-medium">{job.name}</span>
            <span className="shrink-0 text-sm text-mute">
              {[job.material, formatDuration(job.facts.seconds), formatWhen(Date.parse(job.created))].filter(Boolean).join(', ')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function MachineView({ machine }: { machine: Machine }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const status = useForge(({ statuses }) => statuses.find(({ id }) => id === machine.id))
  const data = useForge((state) => state.data)
  const { show, run } = useForge.getState()
  const jobs = data?.jobs.filter((job) => job.machine === machine.id) ?? []
  const entries = data?.log.filter((entry) => entry.machine === machine.name).slice(0, 6) ?? []
  const robot = machine.link === 'robot'

  const remove = async (): Promise<void> => {
    if (await run('Removing', window.jay.forge.remove(machine.id))) show({ machine: null })
  }

  return (
    <div className="animate-enter space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button className="py-1.5! text-sm" onClick={() => show({ machine: null })}>
          Back
        </Button>
        <h3 className="mr-auto min-w-0 truncate">
          <span className="font-wide text-lg font-semibold">{machine.name}</span>
          <span className="ml-3 text-sm text-mute">
            {KIND_NAMES[machine.kind]}, {LINK_INFO[machine.link].name.toLowerCase() === 'simulated' ? 'simulated' : LINK_INFO[machine.link].name}
          </span>
        </h3>
        <Button className="py-1.5! text-sm" onClick={() => setEditing(!editing)}>
          Settings
        </Button>
        <ConfirmButton label="Remove" target={machine.name} onConfirm={() => void remove()} />
      </div>
      {editing && <MachineForm key={machine.id} machine={machine} onDone={() => setEditing(false)} />}
      <Work machine={machine} status={status} />
      <Simulation machine={machine} status={status} />
      <Access machine={machine} />
      {robot ? (
        <RobotProgram machine={machine} />
      ) : (
        <section aria-label="Files for this machine" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-medium">Files</h4>
            <Button className="py-1.5! text-sm" onClick={() => show({ tab: 'prepare' })}>
              Prepare a file
            </Button>
          </div>
          {jobs.length > 0 ? <JobList jobs={jobs} /> : <p className="text-sm text-mute">Nothing yet. Files are made for one machine, so they stay with it.</p>}
        </section>
      )}
      {machine.link !== 'simulated' && <CameraFeed key={`${machine.id} ${machine.camera.address}`} machine={machine} />}
      {entries.length > 0 && (
        <section aria-label="Log" className="space-y-2">
          <h4 className="font-medium">Log</h4>
          <ul className="space-y-1 text-sm text-mute">
            {entries.map(({ at, event, job, sha256 }) => (
              <li key={`${at} ${event}`} className="flex gap-3">
                <span className="w-24 shrink-0 tabular-nums">{formatWhen(Date.parse(at))}</span>
                <span className="text-ink">{EVENT_NAMES[event]}</span>
                <span className="truncate">{[job, sha256].filter(Boolean).join(', ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
