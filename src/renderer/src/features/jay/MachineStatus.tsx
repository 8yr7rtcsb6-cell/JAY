import { useSystem } from '@/stores/system'
import { formatUptime } from '@/lib/time'

const WIDTH = 100
const HEIGHT = 24

function CpuHistory({ samples }: { samples: number[] }): React.JSX.Element {
  const step = WIDTH / 39
  const start = WIDTH - (samples.length - 1) * step
  const points = samples
    .map((value, index) => `${start + index * step},${HEIGHT - 1 - value * (HEIGHT - 2)}`)
    .join(' ')
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="h-6 w-full text-cyan"
      aria-hidden
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function Level({ value }: { value: number }): React.JSX.Element {
  return (
    <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-raised">
      <span
        className={`block h-full origin-left rounded-full transition-transform duration-700 ${value > 0.9 ? 'bg-amber' : 'bg-cyan'}`}
        style={{ transform: `scaleX(${value})` }}
      />
    </span>
  )
}

const percent = (value: number): string => `${Math.round(value * 100)}%`

function Reading({
  name,
  value,
  children
}: {
  name: string
  value: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div>
      <div className="flex flex-col justify-between @lg:flex-row @lg:items-baseline @lg:gap-2">
        <dt className="text-sm text-mute">{name}</dt>
        <dd className="font-medium tabular-nums">{value}</dd>
      </div>
      <div className="mt-1 flex h-6 flex-col justify-center">{children}</div>
    </div>
  )
}

export function MachineStatus(): React.JSX.Element {
  const telemetry = useSystem((state) => state.telemetry)
  const cpuHistory = useSystem((state) => state.cpuHistory)
  if (!telemetry) return <p className="text-mute">Reading this computer…</p>
  const { cpu, memory, disk, uptimeSeconds } = telemetry
  return (
    <dl aria-label="Machine status" className="grid grid-cols-3 gap-x-5">
      <Reading name="CPU" value={percent(cpu)}>
        <CpuHistory samples={cpuHistory} />
      </Reading>
      <Reading name="Memory" value={percent(memory)}>
        <Level value={memory} />
      </Reading>
      {disk === null ? (
        <Reading name="Uptime" value={formatUptime(uptimeSeconds)} />
      ) : (
        <Reading name="Disk" value={percent(disk)}>
          <Level value={disk} />
        </Reading>
      )}
    </dl>
  )
}
