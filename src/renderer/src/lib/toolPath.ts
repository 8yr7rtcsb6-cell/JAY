import type { ForgeJob, Machine, MachineStatus, ToolPath } from '@shared/forge'

/** The last entry that isn't above `value`, in a list that only grows. */
export function lastUpTo(values: ArrayLike<number>, value: number): number {
  let [low, high] = [0, values.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((values[middle] ?? Infinity) <= value) low = middle
    else high = middle - 1
  }
  return low
}

/** A place on the path: just after point `index`, and `part` of the way to the next one. */
export interface PathPlace {
  index: number
  part: number
}

function placeIn(values: Float32Array, share: number): PathPlace {
  const value = share * (values[values.length - 1] ?? 0)
  const index = lastUpTo(values, value)
  const [from, to] = [values[index] ?? 0, values[index + 1] ?? 0]
  return { index, part: to > from ? Math.min(1, Math.max(0, (value - from) / (to - from))) : 0 }
}

/** Where the tool is after a share of the time. */
export const placeByTime = (path: ToolPath, share: number): PathPlace => placeIn(path.times, share)
/** Where the tool is when a share of the file has been read, which is how real machines count. */
export const placeByFile = (path: ToolPath, share: number): PathPlace => placeIn(path.read, share)

export const layerAt = (path: ToolPath, index: number): number => (path.layers.length === 0 ? 0 : lastUpTo(path.layers, index) + 1)

/** The file a machine is working on, when it is one that JAY sent. Names on machines end in the start of the checksum. */
export function workingOn(jobs: ForgeJob[], machine: Machine, { work }: MachineStatus): ForgeJob | undefined {
  if (!work) return undefined
  const own = jobs.filter((job) => job.machine === machine.id)
  if (work.job) return own.find(({ id }) => id === work.job)
  const sum = /-([0-9a-f]{8})\.gcode$/i.exec(work.name)?.[1]?.toLowerCase()
  return sum === undefined ? undefined : own.find(({ sha256 }) => sha256.startsWith(sum))
}
