import { flag, isRecord, number, oneOf, readShape, Refusal, shape, text, whole, type ReadShape } from './fields'

/**
 * JAY Forge: machines, the files made for them, and what may be done with both.
 * Lengths are millimetres with Z up, as on every machine.
 */

export const MACHINE_KINDS = ['printer', 'cnc', 'laser', 'arm'] as const
export type MachineKind = (typeof MACHINE_KINDS)[number]

export const LINKS = ['simulated', 'octoprint', 'prusalink', 'moonraker', 'duet', 'robot'] as const
export type LinkId = (typeof LINKS)[number]

export interface LinkInfo {
  name: string
  kinds: readonly MachineKind[]
  about: string
  /** What the machine asks for. `optional` depends on how the owner set it up. */
  secret: 'none' | 'key' | 'password' | 'optional'
  /** An example of an address. */
  example: string
}

export const LINK_INFO: Record<LinkId, LinkInfo> = {
  simulated: { name: 'Simulated', kinds: MACHINE_KINDS, about: 'Runs inside JAY and moves nothing', secret: 'none', example: '' },
  octoprint: { name: 'OctoPrint', kinds: ['printer'], about: 'Printers connected to an OctoPrint server', secret: 'key', example: 'http://octopi.local' },
  prusalink: { name: 'PrusaLink', kinds: ['printer'], about: 'Prusa’s own interface in its printers', secret: 'password', example: 'http://192.168.1.40' },
  moonraker: { name: 'Klipper (Moonraker)', kinds: ['printer'], about: 'Printers that run Klipper', secret: 'optional', example: 'http://192.168.1.40:7125' },
  duet: { name: 'Duet', kinds: ['printer', 'cnc', 'laser'], about: 'Duet boards with RepRapFirmware 3, without an extra computer', secret: 'optional', example: 'http://duet.local' },
  robot: { name: 'Universal Robots', kinds: ['arm'], about: 'e-Series arms in remote control. Runs programs already on the robot', secret: 'none', example: '192.168.1.40' }
}

export interface MachineCamera {
  /** The address of a picture or an MJPEG stream. Empty when there is none. */
  address: string
  /** The user allowed JAY to show exactly this address. */
  allowed: boolean
}

export interface Machine {
  id: string
  name: string
  kind: MachineKind
  link: LinkId
  /** Empty for a simulated machine. */
  address: string
  /** Only for PrusaLink. */
  user: string
  /** Width, depth and height it can work in. For an arm, how far it reaches. */
  size: [number, number, number]
  /** Lasers: the S value that means full power, as set up in the machine. */
  fullPower: number
  /** OrcaSlicer's preset for this printer. Empty when none was picked. */
  preset: string
  camera: MachineCamera
  /** JAY holds a key or password for it. The secret itself never comes along. */
  secret: boolean
}

const size = number(10, 10_000)
const MACHINE = shape(
  { name: text(60), kind: oneOf(MACHINE_KINDS), link: oneOf(LINKS), width: size, depth: size, height: size },
  { address: text(200), user: text(60), fullPower: whole(1, 100_000), preset: text(200) }
)
export type MachineDraft = ReadShape<typeof MACHINE>

export function parseMachine(value: unknown): MachineDraft {
  if (!isRecord(value)) throw new Refusal('A machine has to be an object')
  const draft = readShape(MACHINE, value) as MachineDraft
  const { kinds, name } = LINK_INFO[draft.link]
  if (!kinds.includes(draft.kind)) throw new Refusal(`${name} doesn’t run this kind of machine`)
  return draft
}

/** `attention` waits for a person. `fault` is a stop or an error that only a person at the machine can clear. */
export type MachineState = 'offline' | 'idle' | 'busy' | 'running' | 'paused' | 'attention' | 'fault'

export interface Temperature {
  name: string
  now: number
  target: number
}

export interface MachineStatus {
  id: string
  state: MachineState
  /** What the machine says, or what to do. Empty when the state says it all. */
  message: string
  /** What it is working on. Null when it isn’t. */
  work: {
    name: string
    progress: number | null
    elapsed: number | null
    left: number | null
    /** Simulated machines only: the id of the file. */
    job?: string
  } | null
  temperatures: Temperature[]
  /** Simulated machines only: how fast time runs, and whether its emergency stop is pressed. */
  simulation: { pace: number; stopped: boolean } | null
}

export const PACES = [1, 10, 60, 600] as const

export const PLATES = ['Textured PEI Plate', 'High Temp Plate', 'Engineering Plate', 'Cool Plate'] as const
export const PLATE_NAMES: Record<(typeof PLATES)[number], string> = {
  'Textured PEI Plate': 'Textured PEI',
  'High Temp Plate': 'Smooth PEI or glass',
  'Engineering Plate': 'Engineering',
  'Cool Plate': 'Cool plate, with glue'
}
export const PLASTICS = ['PLA', 'PETG', 'ABS', 'TPU'] as const
export const SHEETS = ['Plywood', 'MDF', 'Solid wood', 'Acrylic', 'Cardboard', 'Paper', 'Leather', 'Felt', 'Other'] as const
export const STOCKS = ['Softwood', 'Hardwood', 'Plywood', 'MDF', 'Foam', 'Plastic', 'Aluminium', 'Other'] as const

const place = number(-3000, 3000)
/** How to make a file for each kind of machine. This is all that can be asked for. */
const RECIPES = {
  /** Sliced by OrcaSlicer with its own presets. */
  slice: shape(
    { quality: text(200), material: text(200), plate: oneOf(PLATES), infill: whole(0, 100), supports: flag },
    {}
  ),
  /** JAY’s own simple layers. Good enough to watch, never sent to a real printer. */
  layers: shape({ material: oneOf(PLASTICS), layer: number(0.1, 0.6), infill: whole(0, 100) }, {}),
  /** Cuts out the outline of the model at one height. */
  laser: shape(
    { material: oneOf(SHEETS), thickness: number(0.1, 50), power: whole(1, 100), speed: number(10, 30_000), passes: whole(1, 20), at: number(0.01, 0.99) },
    {}
  ),
  /** Carves everything the tool can reach from above. */
  mill: shape(
    {
      material: oneOf(STOCKS),
      tool: number(0.5, 50),
      tip: oneOf(['flat', 'ball']),
      down: number(0.05, 20),
      over: number(0.05, 0.9),
      feed: number(10, 10_000),
      plunge: number(5, 5000),
      spindle: whole(100, 60_000),
      /** What stays at the bottom, so the part stays put and the bed stays whole. */
      leave: number(0, 20)
    },
    {}
  ),
  /** Picks the model up and puts it down somewhere else. */
  carry: shape({ fromX: place, fromY: place, toX: place, toY: place, lift: number(10, 1000), speed: number(10, 1000) }, {})
}
export type RecipeName = keyof typeof RECIPES
export type Recipe = { [K in RecipeName]: { make: K } & ReadShape<(typeof RECIPES)[K]> }[RecipeName]
export type RecipeOf<K extends RecipeName> = Extract<Recipe, { make: K }>

export const RECIPES_FOR: Record<MachineKind, readonly RecipeName[]> = {
  printer: ['slice', 'layers'],
  cnc: ['mill'],
  laser: ['laser'],
  arm: ['carry']
}

export function parseRecipe(value: unknown): Recipe {
  if (!isRecord(value)) throw new Refusal('A recipe has to be an object')
  const { make, ...rest } = value
  const known = Object.keys(RECIPES).find((entry): entry is RecipeName => entry === make)
  if (!known) throw new Refusal(`"make" has to be one of ${Object.keys(RECIPES).join(', ')}`)
  return { make: known, ...readShape(RECIPES[known], rest) } as Recipe
}

/** What JAY read in a manufacturing file. Nothing in here is taken from what a slicer claims, except the time. */
export interface PathFacts {
  /** The space in which it prints, cuts or grips. Null when it never does. */
  work: { min: [number, number, number]; max: [number, number, number] } | null
  /** Every place it moves to. */
  travel: { min: [number, number, number]; max: [number, number, number] } | null
  seconds: number
  /** The slicer knows how the machine speeds up. JAY only counts distances. */
  timeFrom: 'slicer' | 'distance'
  layers: number
  lines: number
  /** Metres of filament. Zero when nothing is extruded. */
  filament: number
  nozzle: number
  bed: number
  /** The highest S value while a beam or spindle is on. */
  power: number
}

/** `stop` means JAY won’t send this file. `look` is for the person to judge. */
export interface Finding {
  level: 'stop' | 'look'
  text: string
}

export interface ForgeJob {
  id: string
  name: string
  /** A file is made for one machine and never sent to another. */
  machine: string
  created: string
  /** Who wrote the file: OrcaSlicer, JAY’s own generators, or somebody else. */
  origin: 'orcaslicer' | 'jay' | 'opened'
  /** Never leaves the simulator. */
  simulationOnly: boolean
  material: string
  /** Size of the model it was made from. Null for an opened file. */
  model: [number, number, number] | null
  settings: string
  bytes: number
  sha256: string
  facts: PathFacts
  findings: Finding[]
}

export interface ForgeEntry {
  at: string
  machine: string
  job: string
  /** The start of the file’s checksum. Empty for a program on a robot. */
  sha256: string
  event: 'approved' | 'declined' | 'started' | 'failed' | 'paused' | 'resumed' | 'stopped'
  simulated: boolean
}

export interface ForgeData {
  machines: Machine[]
  /** Newest first. */
  jobs: ForgeJob[]
  /** Newest first. */
  log: ForgeEntry[]
}

/** The path as one long line. Point `i` is reached by a move of kind `work[i]`. */
export interface ToolPath {
  points: Float32Array<ArrayBuffer>
  /** 1 while it prints, cuts or grips, 0 while it only moves. */
  work: Uint8Array<ArrayBuffer>
  /** Seconds from the start at each point. */
  times: Float32Array<ArrayBuffer>
  /** How much of the file has been read at each point, from 0 to 1. Machines count progress this way. */
  read: Float32Array<ArrayBuffer>
  /** The first point of each printed layer. Empty for other machines. */
  layers: Uint32Array<ArrayBuffer>
}

export interface SlicerPrinter {
  name: string
  vendor: string
  size: [number, number, number]
  /** Made by the user in OrcaSlicer. */
  own: boolean
}
export interface SlicerChoices {
  qualities: string[]
  materials: string[]
  quality: string
  material: string
}

/** What a person confirms before a real machine may start. All of them, every time. */
export const START_CHECKS = {
  clear: 'The machine is clear and the right material and tool are in place',
  stop: 'I can reach its emergency stop, and its guards are in place',
  stay: 'Someone stays with the machine while it runs'
} as const
export type StartCheck = keyof typeof START_CHECKS
export const START_CHECK_IDS = Object.keys(START_CHECKS) as StartCheck[]

/** Kept exactly as the robot wrote them, so nothing can be slipped into the line that is sent. */
export const isRobotProgram = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= 120 && /^[\w-][\w -]*(?:\/[\w-][\w -]*)*\.urp$/.test(name)

const show = (value: number): string => String(Math.round(value * 10) / 10)
export const sizeText = (size: readonly number[]): string => `${size.map(show).join(' × ')} mm`

/** What stands between this file and this machine. The window shows it and the main process enforces it. */
export function checkJob(job: ForgeJob, machine: Machine): Finding[] {
  const found: Finding[] = [...job.findings]
  const { work, travel } = job.facts
  if (job.machine !== machine.id) found.unshift({ level: 'stop', text: 'This file was made for another machine.' })
  if (job.simulationOnly && machine.link !== 'simulated') {
    found.unshift({ level: 'stop', text: 'This file is only for the simulator. Make one with OrcaSlicer for a real printer.' })
  }
  if (!work) {
    found.unshift({ level: 'stop', text: 'Nothing in this file prints, cuts or grips.' })
    return found
  }
  const [width, depth, height] = machine.size
  if (machine.kind === 'arm') {
    const far = Math.max(...[work, travel ?? work].flatMap(({ min, max }) => [min[0], max[0]].flatMap((x) => [min[1], max[1]].map((y) => Math.hypot(x, y)))))
    if (far > width) found.unshift({ level: 'stop', text: `This goes ${show(far)} mm from the arm’s base, and it reaches ${show(width)} mm.` })
    return found
  }
  // A mill counts down from the top of the material, so only the depth of the cut can be compared.
  const tall = machine.kind === 'cnc' ? work.max[2] - work.min[2] : work.max[2]
  const slack = 0.01
  const outside = ({ min, max }: NonNullable<PathFacts['work']>, by: number): boolean =>
    min[0] < -by || min[1] < -by || max[0] > width + by || max[1] > depth + by
  // Many printers clean the nozzle a few millimetres outside the bed. A mill goes around the material.
  const margin = { printer: 10, cnc: 60, laser: slack }[machine.kind]
  if (outside(work, margin) || tall > height + slack) {
    found.unshift({
      level: 'stop',
      text: `This doesn’t fit. The machine has ${sizeText(machine.size)}, and the file works from ${show(work.min[0])}, ${show(work.min[1])} to ${show(work.max[0])}, ${show(work.max[1])}, ${show(tall)} mm ${machine.kind === 'cnc' ? 'deep' : 'high'}.`
    })
  } else if (machine.kind !== 'cnc' && (outside(work, slack) || (travel && outside(travel, slack)))) {
    found.push({ level: 'look', text: 'It goes outside the work area at some point. Many printers do that to clean the nozzle.' })
  }
  return found
}
