import type { Finding, Machine, MachineKind, Recipe } from '@shared/forge'
import { ForgeError, readGcode, type Reading } from './gcode'
import { writeCarry, writeLaser, writeLayers, writeMill, type Written } from './generate'
import { readStl } from './mesh'

/** Work that keeps a processor busy, so it runs beside the main process. */
export type Task =
  | { do: 'read'; kind: MachineKind; file: Uint8Array }
  | { do: 'write'; recipe: Exclude<Recipe, { make: 'slice' }>; machine: Machine; stl: Uint8Array }
  | { do: 'size'; stl: Uint8Array }

export interface TaskResult {
  read: Reading
  write: { file: Uint8Array; model: [number, number, number]; reading: Reading }
  size: [number, number, number]
}
export type TaskReply = { ok: true; value: TaskResult[Task['do']] } | { ok: false; message: string }
export type Compute = <T extends Task>(task: T) => Promise<TaskResult[T['do']]>

function write({ recipe, machine, stl }: Extract<Task, { do: 'write' }>): TaskResult['write'] {
  const solid = readStl(stl)
  const written = ((): Written => {
    switch (recipe.make) {
      case 'laser':
        return writeLaser(solid, recipe, machine)
      case 'mill':
        return writeMill(solid, recipe)
      case 'layers':
        return writeLayers(solid, recipe, machine)
      case 'carry':
        return writeCarry(solid, recipe)
    }
  })()
  const file = new Uint8Array(Buffer.from(written.gcode, 'latin1'))
  // Read back like any other file. What JAY shows and checks is what the file says, not what was meant.
  const reading = readGcode(file, machine.kind)
  const findings: Finding[] = [...reading.findings, ...written.findings]
  return { file, model: solid.size, reading: { ...reading, findings } }
}

export function runTask(task: Task): TaskReply {
  try {
    switch (task.do) {
      case 'read':
        return { ok: true, value: readGcode(task.file, task.kind) }
      case 'write':
        return { ok: true, value: write(task) }
      case 'size':
        return { ok: true, value: readStl(task.stl).size }
    }
  } catch (error) {
    if (error instanceof ForgeError) return { ok: false, message: error.message }
    throw error
  }
}
