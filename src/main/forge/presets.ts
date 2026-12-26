import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RecipeOf, SlicerChoices, SlicerPrinter } from '@shared/forge'
import { isRecord } from '../services/guards'
import { ForgeError } from './gcode'

type Preset = Record<string, unknown>
const KINDS = ['machine', 'process', 'filament'] as const
type Kind = (typeof KINDS)[number]
type Shelf = Record<Kind, Map<string, Preset>>

export interface PresetPlaces {
  /** Folders with one folder per manufacturer, as they come with OrcaSlicer. */
  system: string[]
  /** What the user made in OrcaSlicer, one folder per account. */
  user: string[]
}

export interface Presets {
  printers: () => Promise<SlicerPrinter[]>
  choices: (printer: string) => Promise<SlicerChoices>
  /** The three files that OrcaSlicer needs, complete and without anything that runs or connects. */
  settings: (printer: string, recipe: RecipeOf<'slice'>) => Promise<Record<Kind, Preset>>
}

/**
 * A preset may name scripts to run on the finished file, and it can hold the address and key of a
 * print server. Slicing needs neither.
 */
const LEFT_OUT = /^(?:post_process|print_?host.*|bbl_use_printhost|host_type|url|inherits|compatible_printers.*|compatible_prints.*)$/

const GENERIC = 'OrcaFilamentLibrary'

async function readFolder(folder: string): Promise<Map<string, Preset>> {
  const names = await readdir(folder, { recursive: true }).catch(() => [])
  const presets = await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(async (name) => {
        try {
          const value: unknown = JSON.parse(await readFile(join(folder, name), 'utf8'))
          return isRecord(value) && typeof value['name'] === 'string' ? value : null
        } catch {
          return null
        }
      })
  )
  return new Map(presets.flatMap((preset) => (preset ? [[String(preset['name']), preset]] : [])))
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : typeof value === 'string' && value ? [value] : [])

/** The corners of the bed, such as "0x0", "250x210". A round bed has many of them. */
function sizeOf(machine: Preset): SlicerPrinter['size'] | null {
  const corners = listOf(machine['printable_area']).flatMap((entry) => entry.split(',')).map((entry) => entry.split('x').map(Number))
  const height = Number(listOf(machine['printable_height'])[0])
  const side = (index: number): number => Math.max(...corners.map((corner) => corner[index] ?? NaN)) - Math.min(...corners.map((corner) => corner[index] ?? NaN))
  const size: SlicerPrinter['size'] = [side(0), side(1), height]
  return size.every((value) => value >= 10 && value <= 10_000) ? size : null
}

/**
 * A condition is a formula in OrcaSlicer’s own language. JAY reads the two comparisons that its presets
 * really use, and says no to everything else rather than guess or run it.
 */
function holds(condition: string, machine: Preset): boolean {
  const notes = listOf(machine['printer_notes']).join('\n')
  return condition.split(/\s+and\s+/).every((part) => {
    const note = /^printer_notes([=!])~\/\.\*([\w.-]+)\.\*\/$/.exec(part.trim())
    if (note) return notes.includes(note[2] ?? '') === (note[1] === '=')
    const nozzle = /^nozzle_diameter\[0\]==([\d.]+)$/.exec(part.trim())
    return nozzle !== null && Number(nozzle[1]) === Number(listOf(machine['nozzle_diameter'])[0])
  })
}

export function createPresets(places: () => Promise<PresetPlaces>): Presets {
  let known: { key: string; vendors: Map<string, Promise<Shelf>>; printers?: Promise<SlicerPrinter[]> } | null = null

  const open = async (): Promise<{ found: PresetPlaces; vendors: Map<string, Promise<Shelf>> }> => {
    const found = await places()
    const key = JSON.stringify(found)
    if (known?.key !== key) known = { key, vendors: new Map() }
    return { found, vendors: known.vendors }
  }
  /** Files are read when somebody asks for them: OrcaSlicer comes with thousands. */
  const shelf = async (name: string, folders: string[]): Promise<Shelf> => {
    const { vendors } = await open()
    const before = vendors.get(name)
    if (before) return before
    const next = (async () => {
      const read = async (kind: Kind): Promise<Map<string, Preset>> => {
        const all = await Promise.all(folders.map((folder) => readFolder(join(folder, kind))))
        // The first folder wins, so what the user updated goes before what came with the program.
        return new Map(all.reverse().flatMap((map) => [...map]))
      }
      const [machine, process, filament] = await Promise.all(KINDS.map(read))
      return { machine: machine ?? new Map(), process: process ?? new Map(), filament: filament ?? new Map() }
    })()
    vendors.set(name, next)
    return next
  }
  const vendorsIn = async ({ system }: PresetPlaces): Promise<string[]> => {
    const names = await Promise.all(system.map((folder) => readdir(folder, { withFileTypes: true }).catch(() => [])))
    return [...new Set(names.flat().filter((entry) => entry.isDirectory()).map(({ name }) => name))].sort()
  }
  const vendorShelf = (vendor: string, { system }: PresetPlaces): Promise<Shelf> => shelf(`system/${vendor}`, system.map((folder) => join(folder, vendor)))
  const userShelf = async ({ user }: PresetPlaces): Promise<Shelf> => shelf('user', user)

  /** A preset with everything it inherits. The names it stands on come along, the nearest first. */
  const flatten = (name: string, kind: Kind, shelves: Shelf[]): { preset: Preset; line: string[] } | null => {
    const line: string[] = []
    const layers: Preset[] = []
    for (let next: string | undefined = name; next; ) {
      const wanted: string = next
      const found = shelves.map((entry) => entry[kind].get(wanted)).find((entry) => entry !== undefined)
      if (!found || line.includes(wanted)) return null
      line.push(wanted)
      layers.unshift(found)
      next = listOf(found['inherits'])[0]
    }
    return { preset: Object.assign({}, ...layers) as Preset, line }
  }

  const usable = (preset: Preset): boolean => preset['instantiation'] !== 'false'

  /** Where a printer comes from, and everything that may go with it. */
  const locate = async (printer: string): Promise<{ shelves: Shelf[]; preset: Preset; line: string[] }> => {
    const { found } = await open()
    const user = await userShelf(found)
    for (const vendor of await vendorsIn(found)) {
      const own = await vendorShelf(vendor, found)
      const shelves = [user, own]
      const made = flatten(printer, 'machine', shelves)
      if (made) return { shelves: vendor === GENERIC ? shelves : [...shelves, await vendorShelf(GENERIC, found)], ...made }
    }
    throw new ForgeError('OrcaSlicer doesn’t have this printer any more. Pick it again.')
  }
  const fitting = (kind: 'process' | 'filament', { shelves, line, preset }: { shelves: Shelf[]; line: string[]; preset: Preset }): string[] => {
    const names = shelves.flatMap((entry) => [...entry[kind].values()]).filter(usable).map((preset) => String(preset['name']))
    return [...new Set(names)].filter((name) => {
      const made = flatten(name, kind, shelves)
      if (!made) return false
      const fits = listOf(made.preset['compatible_printers'])
      if (fits.length > 0) return fits.some((entry) => line.includes(entry))
      return listOf(made.preset['compatible_printers_condition']).every((entry) => !entry || holds(entry, preset))
    })
  }

  return {
    async printers() {
      const { found } = await open()
      if (!known) return []
      known.printers ??= (async () => {
        const user = await userShelf(found)
        const list: SlicerPrinter[] = []
        for (const vendor of await vendorsIn(found)) {
          const own = await vendorShelf(vendor, found)
          for (const [from, mine] of [[own, false], [user, true]] as const) {
            for (const preset of from.machine.values()) {
              const name = String(preset['name'])
              if (!usable(preset) || list.some((entry) => entry.name === name) || preset['type'] === 'machine_model') continue
              const made = flatten(name, 'machine', [user, own])
              const size = made && sizeOf(made.preset)
              if (size) list.push({ name, vendor: mine ? 'Yours' : vendor, size, own: mine })
            }
          }
        }
        return list.sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name, 'en', { numeric: true }))
      })()
      return known.printers
    },
    async choices(printer) {
      const place = await locate(printer)
      const [qualities, materials] = [fitting('process', place), fitting('filament', place)]
      const pick = (list: string[], wanted: unknown, otherwise: RegExp): string =>
        listOf(wanted).find((name) => list.includes(name)) ?? list.find((name) => otherwise.test(name)) ?? list[0] ?? ''
      return {
        qualities,
        materials,
        quality: pick(qualities, place.preset['default_print_profile'], /^0\.20?mm/),
        material: pick(materials, place.preset['default_filament_profile'], /generic pla\b/i)
      }
    },
    async settings(printer, recipe) {
      const place = await locate(printer)
      const get = (kind: 'process' | 'filament', name: string): Preset => {
        const made = fitting(kind, place).includes(name) ? flatten(name, kind, place.shelves) : null
        if (!made) throw new ForgeError(`OrcaSlicer doesn’t have “${name}” for this printer any more. Pick again.`)
        return made.preset
      }
      const clean = (type: Kind, preset: Preset, more: Preset): Preset => ({
        ...Object.fromEntries(Object.entries(preset).filter(([name]) => !LEFT_OUT.test(name))),
        type,
        from: 'system',
        instantiation: 'true',
        ...more
      })
      // They fit, JAY checked. OrcaSlicer would compare names, and a printer of the user’s own isn’t on any list.
      const fits = { compatible_printers: [printer] }
      return {
        machine: clean('machine', place.preset, { name: printer }),
        process: clean('process', get('process', recipe.quality), {
          ...fits,
          name: recipe.quality,
          sparse_infill_density: `${recipe.infill}%`,
          enable_support: recipe.supports ? '1' : '0',
          curr_bed_type: recipe.plate
        }),
        filament: clean('filament', get('filament', recipe.material), { ...fits, name: recipe.material })
      }
    }
  }
}
