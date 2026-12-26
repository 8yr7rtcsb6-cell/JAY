import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { launch, WorkError } from '../engineering/launch'
import { isRecord } from '../services/guards'
import { ForgeError, MOST_BYTES } from './gcode'
import type { PresetPlaces } from './presets'

export interface SliceFiles {
  stl: Uint8Array
  settings: Record<'machine' | 'process' | 'filament', Record<string, unknown>>
}
export type Slice = (command: string, files: SliceFiles, signal?: AbortSignal) => Promise<Uint8Array>

const SECONDS = 600

const isAppImage = (command: string): boolean => /\.appimage$/i.test(command)
/** An AppImage usually mounts itself. Where the system can’t do that, it can unpack itself instead. */
const extraFor = (command: string): Record<string, string> =>
  isAppImage(command) && !existsSync('/dev/fuse') ? { APPIMAGE_EXTRACT_AND_RUN: '1' } : {}

/** Slices one model with OrcaSlicer’s command line, in an empty folder and with nothing but these files. */
export const createSlice = (temporary: string): Slice => async (command, { stl, settings }, signal) => {
  await mkdir(temporary, { recursive: true })
  const folder = await mkdtemp(join(temporary, 'job-'))
  try {
    for (const name of ['home', 'data', 'out']) await mkdir(join(folder, name))
    await writeFile(join(folder, 'model.stl'), asBinary(stl))
    for (const [name, value] of Object.entries(settings)) await writeFile(join(folder, `${name}.json`), JSON.stringify(value))
    await launch({
      command,
      args: [
        '--datadir', join(folder, 'data'),
        '--outputdir', join(folder, 'out'),
        '--load-settings', `${join(folder, 'machine.json')};${join(folder, 'process.json')}`,
        '--load-filaments', join(folder, 'filament.json'),
        '--arrange', '1', '--ensure-on-bed', '--slice', '0', join(folder, 'model.stl')
      ],
      folder,
      seconds: SECONDS,
      extra: extraFor(command),
      signal
    })
    const made = (await readdir(join(folder, 'out'))).filter((name) => name.endsWith('.gcode'))
    const [first] = made
    if (!first) throw new WorkError(await reasonIn(join(folder, 'out', 'result.json')))
    if (made.length > 1) throw new WorkError('This needs more than one plate. Print fewer things at once.')
    const path = join(folder, 'out', first)
    if ((await stat(path)).size > MOST_BYTES) throw new WorkError('The file is larger than 150 MB, which is more than JAY can check.')
    return new Uint8Array(await readFile(path))
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}

/**
 * OrcaSlicer takes an STL for text unless one of the first bytes is above 127, and a plain box may have
 * none. It works out the normals itself, so the first one can carry such a byte.
 */
function asBinary(stl: Uint8Array): Uint8Array {
  const copy = Uint8Array.from(stl)
  if (copy.length > 96) new DataView(copy.buffer).setFloat32(84, -1, true)
  return copy
}

/** On Linux OrcaSlicer writes down why it gave up. */
async function reasonIn(path: string): Promise<string> {
  const otherwise = 'OrcaSlicer couldn’t make a file. Check that the model fits on the bed and has no gaps.'
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    const said = isRecord(value) && typeof value['error_string'] === 'string' ? value['error_string'].replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) : ''
    return said && !/^success/i.test(said) ? `OrcaSlicer said: ${said}` : otherwise
  } catch {
    return otherwise
  }
}

/** A small cube, to see that the program works. */
function testCube(): Uint8Array {
  const side = 10
  const corner = (index: number): number[] => [index & 1 ? side : 0, index & 2 ? side : 0, index & 4 ? side : 0]
  const faces = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 1, 3, 7, 1, 7, 5, 3, 2, 6, 3, 6, 7, 2, 0, 4, 2, 4, 6]
  const stl = Buffer.alloc(84 + 12 * 50)
  stl.writeUInt32LE(12, 80)
  faces.forEach((index, place) => corner(index).forEach((value, axis) => stl.writeFloatLE(value, 84 + Math.floor(place / 3) * 50 + 12 + (place % 3) * 12 + axis * 4)))
  return new Uint8Array(stl)
}

/** Tries the program for real and returns its version. */
export const createSlicerCheck = (slice: Slice) => async (command: string): Promise<string> => {
  const file = await slice(command, {
    stl: testCube(),
    settings: {
      machine: {
        type: 'machine', name: 'JAY test', from: 'system', instantiation: 'true', printer_technology: 'FFF', gcode_flavor: 'marlin', nozzle_diameter: ['0.4'],
        printable_area: ['0x0', '200x0', '200x200', '0x200'], printable_height: '200', machine_start_gcode: 'G28', machine_end_gcode: 'M84',
        layer_change_gcode: 'G92 E0'
      },
      process: { type: 'process', name: 'JAY test', from: 'system', instantiation: 'true', compatible_printers: ['JAY test'], layer_height: '0.3' },
      filament: { type: 'filament', name: 'JAY test', from: 'system', instantiation: 'true', compatible_printers: ['JAY test'], filament_type: ['PLA'] }
    }
  })
  return /generated by OrcaSlicer ([\w.-]+)/i.exec(Buffer.from(file.subarray(0, 2000)).toString('latin1'))?.[1] ?? ''
}

/** Where OrcaSlicer keeps its presets. JAY only reads them. */
export function createPresetPlaces(command: () => Promise<string>, cache: string): () => Promise<PresetPlaces> {
  const { env, platform } = process
  const home = env['HOME'] ?? env['USERPROFILE'] ?? ''
  const data =
    platform === 'win32'
      ? join(env['APPDATA'] ?? home, 'OrcaSlicer')
      : platform === 'darwin'
        ? join(home, 'Library', 'Application Support', 'OrcaSlicer')
        : join(env['XDG_CONFIG_HOME'] ?? join(home, '.config'), 'OrcaSlicer')

  return async () => {
    const program = await realpath(await command())
    const beside = dirname(program)
    const candidates = [
      join(beside, 'resources', 'profiles'),
      join(beside, '..', 'resources', 'profiles'),
      join(beside, '..', 'Resources', 'profiles'),
      join(beside, '..', 'share', 'OrcaSlicer', 'profiles')
    ].filter((folder) => existsSync(folder))
    const bundled = candidates.length > 0 ? candidates : isAppImage(program) ? [await unpack(program, cache)] : []
    const accounts = await readdir(join(data, 'user'), { withFileTypes: true }).catch(() => [])
    const system = [join(data, 'system'), ...bundled].filter((folder) => existsSync(folder))
    if (system.length === 0) throw new ForgeError('JAY can’t find OrcaSlicer’s printer presets. Open OrcaSlicer once and set up your printer.')
    return { system, user: accounts.filter((entry) => entry.isDirectory()).map(({ name }) => join(data, 'user', name)) }
  }
}

/** The presets are inside the AppImage. They are unpacked once for each version of the program. */
async function unpack(program: string, cache: string): Promise<string> {
  const { size, mtimeMs } = await stat(program)
  const place = join(cache, `${basename(program).replace(/[^\w.-]/g, '')}-${size}-${Math.round(mtimeMs)}`)
  if (existsSync(place)) return place
  await rm(cache, { recursive: true, force: true })
  const folder = join(cache, 'unpacking')
  await mkdir(join(folder, 'home'), { recursive: true })
  await launch({ command: program, args: ['--appimage-extract', 'resources/profiles/*'], folder, seconds: 120 })
  const profiles = join(folder, 'squashfs-root', 'resources', 'profiles')
  if (!existsSync(profiles)) throw new ForgeError('JAY can’t read the presets in this AppImage. Open OrcaSlicer once and set up your printer.')
  await rename(profiles, place)
  await rm(folder, { recursive: true, force: true })
  return place
}
