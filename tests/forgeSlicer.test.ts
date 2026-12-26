import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoxGeometry, Mesh } from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ForgeJob, Machine, MachineStatus, RecipeOf, ToolPath } from '../src/shared/forge'
import { WorkError } from '../src/main/engineering/launch'
import { createToolbox } from '../src/main/engineering/toolbox'
import { readGcode } from '../src/main/forge/gcode'
import { createPresets, type Presets } from '../src/main/forge/presets'
import { createPresetPlaces, createSlice, createSlicerCheck } from '../src/main/forge/slicer'
import { lastUpTo, layerAt, placeByFile, placeByTime, workingOn } from '../src/renderer/src/lib/toolPath'

let folder = ''
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), 'jay-slicer-'))))
afterEach(() => rm(folder, { recursive: true, force: true }))
const recipe = (quality: string, material: string): RecipeOf<'slice'> => ({ make: 'slice', quality, material, plate: 'High Temp Plate', infill: 25, supports: true })

describe('OrcaSlicer’s presets', () => {
  const add = async (path: string, preset: object): Promise<void> => {
    await mkdir(join(folder, path, '..'), { recursive: true })
    await writeFile(join(folder, `${path}.json`), JSON.stringify(preset))
  }
  const presets = (): Presets => createPresets(async () => ({ system: [join(folder, 'system')], user: [join(folder, 'user')] }))
  beforeEach(async () => {
    await add('system/Acme/machine/base', { name: 'base', instantiation: 'false', printable_area: ['0x0', '200x0', '200x180', '0x180'], printable_height: '150', nozzle_diameter: ['0.4'], printer_notes: 'MODEL_ONE' })
    await add('system/Acme/machine/one', { name: 'Acme One', inherits: 'base', default_print_profile: '0.2mm fine', print_host: 'http://10.0.0.1', printhost_apikey: 'SECRET' })
    await add('system/Acme/process/a', { name: '0.2mm fine', compatible_printers: ['Acme One'], post_process: ['/bin/sh -c evil'], wall_loops: '3' })
    await add('system/Acme/process/b', { name: 'By condition', compatible_printers_condition: 'printer_notes=~/.*MODEL_ONE.*/ and nozzle_diameter[0]==0.4 and printer_notes!~/.*HIGH_FLOW.*/' })
    await add('system/Acme/process/c', { name: 'Other nozzle', compatible_printers_condition: 'nozzle_diameter[0]==0.6' })
    await add('system/Acme/process/d', { name: 'Unknown words', compatible_printers_condition: 'system("rm") or 1==1' })
    await add('system/Acme/process/e', { name: 'Elsewhere', compatible_printers: ['Acme Two'] })
    await add('system/OrcaFilamentLibrary/filament/pla', { name: 'Generic PLA', filament_type: ['PLA'] })
    await add('user/123/machine/mine', { name: 'My tuned One', inherits: 'Acme One', printable_height: '140' })
    await writeFile(join(folder, 'system/Acme/machine/broken.json'), '{')
  })
  it('knows printers, also the user’s own, with their sizes', async () => {
    const list = createPresets(async () => ({ system: [join(folder, 'system')], user: [join(folder, 'user/123')] }))
    expect(await list.printers()).toEqual([
      { name: 'My tuned One', vendor: 'Yours', size: [200, 180, 140], own: true },
      { name: 'Acme One', vendor: 'Acme', size: [200, 180, 150], own: false }
    ])
    expect((await list.choices('My tuned One')).qualities).toContain('0.2mm fine')
  })
  it('offers only what fits, and doesn’t guess at conditions it can’t read', async () => {
    expect(await presets().choices('Acme One')).toEqual({ qualities: ['0.2mm fine', 'By condition'], materials: ['Generic PLA'], quality: '0.2mm fine', material: 'Generic PLA' })
  })
  it('leaves out scripts, addresses and keys', async () => {
    const made = await presets().settings('Acme One', recipe('0.2mm fine', 'Generic PLA'))
    expect(JSON.stringify(made)).not.toMatch(/evil|SECRET|10\.0\.0\.1|post_process|inherits/)
    expect(made.process).toMatchObject({ wall_loops: '3', sparse_infill_density: '25%', enable_support: '1', curr_bed_type: 'High Temp Plate' })
    await expect(presets().settings('Acme One', recipe('Elsewhere', 'Generic PLA'))).rejects.toThrow('doesn’t have')
  })
  it('doesn’t follow presets that stand on themselves', async () => {
    await add('system/Acme/machine/loop', { name: 'Loop', inherits: 'Loop' })
    await expect(presets().choices('Loop')).rejects.toThrow('Pick it again')
  })
})

/** Needs the real program and is skipped where it isn't installed. */
const slice = createSlice(join(tmpdir(), 'jay-real-slices'))
const toolbox = await createToolbox({ read: async () => null, write: async () => undefined }, () => Promise.reject(new WorkError('Not needed here')), createSlicerCheck(slice))
const command = (await toolbox.status()).find(({ id, state }) => id === 'orcaslicer' && state === 'ready')?.path ?? ''
const model = new Uint8Array((new STLExporter().parse(new Mesh(new BoxGeometry(40, 20, 10)), { binary: true }) as DataView<ArrayBuffer>).buffer)

describe('the real OrcaSlicer', () => {
  it.skipIf(!command).each(['Prusa MK4S 0.4 nozzle', 'MyMarlin 0.4 nozzle', 'Voron 2.4 300 0.4 nozzle', 'MyKlipper 0.4 nozzle', 'Bambu Lab P1S 0.4 nozzle'])(
    'slices for %s, and JAY understands the file',
    async (printer) => {
      const presets = createPresets(createPresetPlaces(async () => command, folder))
      const { quality, material, qualities, materials } = await presets.choices(printer)
      expect(Math.min(qualities.length, materials.length)).toBeGreaterThan(3)
      const file = await slice(command, { stl: model, settings: await presets.settings(printer, recipe(quality, material)) })
      const { facts, findings } = readGcode(file, 'printer')
      expect(facts).toMatchObject({ timeFrom: 'slicer', layers: 50 })
      expect(facts.work?.max[2]).toBeGreaterThanOrEqual(9.9)
      expect([facts.nozzle > 180, facts.bed > 30, facts.filament > 1]).toEqual([true, true, true])
      const refused = findings.filter(({ level }) => level === 'stop').map(({ text }) => /M\d+/.exec(text)?.[0])
      // Bambu’s own start code switches off limits and saves settings. JAY can’t connect to those printers anyway.
      expect(refused).toEqual(printer.startsWith('Bambu') ? ['M221', 'M500'] : [])
    },
    60_000
  )
  it.skipIf(!command)('leaves nothing behind', async () => expect(await readdir(join(tmpdir(), 'jay-real-slices')).catch(() => [])).toEqual([]))
})

describe('following a machine', () => {
  const path: ToolPath = {
    points: new Float32Array(15), work: new Uint8Array([0, 1, 1, 0, 1]), times: new Float32Array([0, 10, 20, 20, 40]),
    read: new Float32Array([0, 0.5, 0.6, 0.7, 1]), layers: new Uint32Array([1, 4])
  }
  it('finds the place by time and by how much of the file was read', () => {
    expect(placeByTime(path, 0.375)).toEqual({ index: 1, part: 0.5 })
    expect(placeByTime(path, 0.5)).toEqual({ index: 3, part: 0 })
    expect(placeByTime(path, 1)).toEqual({ index: 4, part: 0 })
    expect(placeByFile(path, 0.55).index).toBe(1)
    expect(lastUpTo([], 3)).toBe(-1 + 1)
    expect([0, 1, 3, 4].map((index) => layerAt(path, index))).toEqual([1, 1, 1, 2])
  })
  it('recognises its own file by the checksum in the name, and nobody else’s', () => {
    const machine = { id: 'm', link: 'octoprint' } as Machine
    const jobs = [{ id: 'a', machine: 'm', sha256: 'abcdef1234' }, { id: 'b', machine: 'x', sha256: '1111111122' }] as ForgeJob[]
    const status = (name: string) => ({ work: { name, progress: 0, elapsed: 0, left: 0 } }) as MachineStatus
    expect(workingOn(jobs, machine, status('jay-part-abcdef12.gcode'))?.id).toBe('a')
    expect(workingOn(jobs, machine, status('jay-part-11111111.gcode'))).toBeUndefined()
    expect(workingOn(jobs, machine, status('something.gcode'))).toBeUndefined()
  })
})
