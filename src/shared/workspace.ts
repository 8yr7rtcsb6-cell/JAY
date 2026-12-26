import { flag, isRecord, listOf, number, oneOf, readShape, Refusal, schemaOf, shape, text, triple, whole, type Field, type ReadShape } from './fields'
import { SHAPE_KINDS, type Material, type Vec3 } from './scene'

/**
 * Everything words can do in the 3D workspace. An AI model answers with a list of these commands,
 * and the app carries them out with its own code. What isn't in here can't happen: a command is only
 * data, and nothing a model writes is ever run.
 */

export const MOST_COMMANDS = 60
/** What one request may add to the scene. */
export const MOST_NEW_OBJECTS = 100
export const MOST_OBJECTS = 1000
/** Millimetres. */
export const SIZE_RANGE = { min: 0.1, max: 2000 }
export const FARTHEST = 2000
const MOST_TARGETS = 100
const NAME_LENGTH = 60

export const COLORS = {
  red: '#ef4444', orange: '#ff9f45', yellow: '#facc15', green: '#4ade80', blue: '#5b8cff', cyan: '#38e1ff', turquoise: '#2dd4bf',
  purple: '#a78bfa', violet: '#a78bfa', pink: '#f472b6', brown: '#8b5e3c', black: '#1a1d24', white: '#ffffff', grey: '#9ca3af', gray: '#9ca3af',
  gold: '#e6b422', silver: '#cfd6df'
} as const

export const FINISHES = {
  matte: { opacity: 1, roughness: 0.95, metalness: 0 },
  plastic: { opacity: 1, roughness: 0.3, metalness: 0 },
  metal: { opacity: 1, roughness: 0.25, metalness: 1 },
  glass: { opacity: 0.35, roughness: 0.05, metalness: 0 },
  glossy: { roughness: 0.1 }
} satisfies Record<string, Partial<Material>>
export type Finish = keyof typeof FINISHES

const isColorName = (value: string): value is keyof typeof COLORS => Object.hasOwn(COLORS, value)

/** A name people know, or any other colour as hex. Always read as hex. */
const color: Field<string> = {
  schema: { type: 'string', pattern: `^(${Object.keys(COLORS).join('|')}|#[0-9a-f]{6})$` },
  read: (value, name) => {
    const wanted = typeof value === 'string' ? value.trim().toLowerCase() : ''
    if (isColorName(wanted)) return COLORS[wanted]
    if (/^#[0-9a-f]{6}$/.test(wanted)) return wanted
    throw new Refusal(`"${name}" has to be ${Object.keys(COLORS).join(', ')}, or a hex colour such as #ff8800`)
  }
}

const finish = oneOf(Object.keys(FINISHES) as Finish[])
const length = number(SIZE_RANGE.min, SIZE_RANGE.max)
const place = number(-FARTHEST, FARTHEST)
const degrees = number(-3600, 3600)
const axis = oneOf(['x', 'y', 'z'])
const name = text(NAME_LENGTH)
/** Refs from the scene, `selected`, `all`, `new`, the ref a create command gave itself, or a name. */
const what = listOf(name, MOST_TARGETS)

export const LAYOUTS = ['row', 'stack', 'grid', 'circle', 'center'] as const
export type Layout = (typeof LAYOUTS)[number]

/**
 * Ollama writes required fields in alphabetical order, and then the others in that order too. Small
 * models can't go back, so what has to be decided first needs a name that comes first.
 */
const COMMANDS = {
  create: shape(
    { place: triple(place), shape: oneOf([...SHAPE_KINDS, 'lamp']), size: triple(length) },
    {
      ref: name, name, axis, degrees, color, finish, opacity: number(0, 1)
    }
  ),
  resize: shape({ what }, { width: length, height: length, depth: length, factor: number(0.01, 100), proportional: flag }),
  move: shape({ what }, { x: place, z: place, bottom: place, dx: place, dy: place, dz: place }),
  turn: shape({ what, axis, degrees }, {}),
  paint: shape({ what }, { color, finish, opacity: number(0, 1), wireframe: flag }),
  rename: shape({ what, name }, {}),
  copy: shape({ what }, { count: whole(1, 50), dx: place, dy: place, dz: place }),
  delete: shape({ what }, {}),
  arrange: shape({ what, layout: oneOf(LAYOUTS) }, { gap: number(0, FARTHEST), axis: oneOf(['x', 'z']) }),
  assemble: shape({ what }, { layout: oneOf(['stack', 'row', 'center']), name }),
  explode: shape({ what }, { amount: number(0.1, 5) }),
  collapse: shape({ what }, {}),
  group: shape({ what }, { name }),
  ungroup: shape({ what }, {}),
  ground: shape({ what }, {}),
  select: shape({ what }, {})
}

type Commands = typeof COMMANDS
export type CommandName = keyof Commands
export type WorkspaceCommand = { [K in CommandName]: { do: K } & ReadShape<Commands[K]> }[CommandName]
export type Command<K extends CommandName> = Extract<WorkspaceCommand, { do: K }>

/** What the fields can't say one by one. */
function checkSense(command: WorkspaceCommand): void {
  const has = (...names: string[]): boolean => names.some((entry) => entry in command)
  switch (command.do) {
    case 'resize':
      if (has('factor') === has('width', 'height', 'depth')) throw new Refusal('Give either "factor", or some of "width", "height" and "depth"')
      if (command.proportional && [command.width, command.height, command.depth].filter((entry) => entry !== undefined).length > 1) {
        throw new Refusal('"proportional" works with one of "width", "height" and "depth"')
      }
      return
    case 'move':
      if (!has('x', 'z', 'bottom', 'dx', 'dy', 'dz')) throw new Refusal('Say where to, with "x", "z" and "bottom", or by how much, with "dx", "dy" and "dz"')
      if ((has('x') && has('dx')) || (has('z') && has('dz')) || (has('bottom') && has('dy'))) throw new Refusal('Use a place or a distance for one direction, not both')
      return
    case 'paint':
      if (!has('color', 'finish', 'opacity', 'wireframe')) throw new Refusal('Give "color", "finish", "opacity" or "wireframe"')
      return
    case 'create':
      if (has('axis') !== has('degrees')) throw new Refusal('"axis" and "degrees" belong together')
      if (['selected', 'all', 'new'].includes(command.ref ?? '')) throw new Refusal(`"${command.ref}" can’t be a ref`)
      return
    default:
  }
}

export function parseCommand(value: unknown): WorkspaceCommand {
  if (!isRecord(value)) throw new Refusal('A command has to be an object')
  const { do: verb, ...rest } = value
  const known = Object.keys(COMMANDS).find((entry): entry is CommandName => entry === verb)
  if (!known) throw new Refusal(`"do" has to be one of ${Object.keys(COMMANDS).join(', ')}`)
  // `readShape` returns exactly what the shape describes, which TypeScript can't follow this far.
  const command = { do: known, ...readShape(COMMANDS[known], rest) } as WorkspaceCommand
  checkSense(command)
  return command
}

export function parseCommands(value: unknown): WorkspaceCommand[] {
  if (!Array.isArray(value) || value.length === 0) throw new Refusal('"commands" has to be a list with at least one command')
  if (value.length > MOST_COMMANDS) throw new Refusal(`That’s more than ${MOST_COMMANDS} commands`)
  const refs = new Set<string>()
  return value.map((entry: unknown, index) => {
    try {
      const command = parseCommand(entry)
      if (command.do === 'create' && command.ref) {
        if (refs.has(command.ref)) throw new Refusal(`The ref "${command.ref}" is used twice`)
        refs.add(command.ref)
      }
      return command
    } catch (error) {
      if (error instanceof Refusal) throw new Refusal(`Command ${index + 1}: ${error.message}`)
      throw error
    }
  })
}

/** What an AI model answers with. */
export type Plan =
  | { answer: 'build'; commands: WorkspaceCommand[] }
  /** Something has to be asked first. */
  | { answer: 'unclear'; question: string }
  /** It wasn't about the workspace after all. */
  | { answer: 'chat' }

const ANSWERS = ['build', 'unclear', 'chat'] as const
const question = text(300)

/** These need something that is already there. */
const NEEDS_SCENE: CommandName[] = ['delete', 'select', 'explode', 'collapse', 'ungroup', 'rename', 'move', 'paint', 'resize', 'copy']

/**
 * The JSON schema of a plan. With an empty scene it offers only what makes sense there, because a
 * small model otherwise tries to change what doesn't exist.
 */
export function planSchema({ objects, sure }: WorkspaceView): object {
  const offered = Object.entries(COMMANDS).filter(([verb]) => objects.length > 0 || !NEEDS_SCENE.some((entry) => entry === verb))
  const answer = (kind: Plan['answer'], properties: object): object => ({
    type: 'object',
    // The analysis comes first, so a small model works things out before it decides. Nobody reads it.
    properties: { analysis: { type: 'string', maxLength: 500 }, answer: { type: 'string', enum: [kind] }, ...properties },
    required: ['analysis', 'answer', ...Object.keys(properties)],
    additionalProperties: false
  })
  return {
    anyOf: [
      answer('build', {
        commands: {
          type: 'array',
          minItems: 1,
          maxItems: MOST_COMMANDS,
          items: { anyOf: offered.map(([verb, fields]) => schemaOf(fields, { do: verb })) }
        }
      }),
      answer('unclear', { question: question.schema }),
      ...(sure ? [] : [answer('chat', {})])
    ]
  }
}

/** The names of all commands with what they take, for a prompt. A question mark means it can be left out. */
export const COMMAND_LIST = Object.entries(COMMANDS)
  .map(([verb, { must, may }]) => `- ${verb}: ${[...Object.keys(must), ...Object.keys(may).map((entry) => `${entry}?`)].join(', ')}`)
  .join('\n')

export function parsePlan(value: unknown): Plan {
  if (!isRecord(value)) throw new Refusal('The answer has to be one JSON object')
  switch (value['answer']) {
    case 'build':
      return { answer: 'build', commands: parseCommands(value['commands']) }
    case 'unclear':
      return { answer: 'unclear', question: question.read(value['question'], 'question') }
    case 'chat':
      return { answer: 'chat' }
    default:
      throw new Refusal(`"answer" has to be one of ${ANSWERS.join(', ')}`)
  }
}

/** One object as an AI model gets to know it. Lengths in millimetres, in the scene. */
export interface WorkspaceObject {
  /** Stands for the object in commands. Real ids never leave the interface. */
  ref: string
  name: string
  kind: string
  /** Width, height and depth. Null when it isn't known. */
  size: Vec3 | null
  x: number
  z: number
  /** How high its underside is. */
  bottom: number
  color?: string
  /** The ref of the group or object it belongs to. */
  inside?: string
  selected?: true
}

/** The scene, as far as a model needs it to understand a request. */
export interface WorkspaceView {
  objects: WorkspaceObject[]
  /** How many objects were left out to keep it short. */
  more: number
  /** The user typed /build, so there is no doubt what it is about. */
  sure?: true
}
export const MOST_VIEWED = 60

const viewed = shape(
  { ref: text(8), name: text(NAME_LENGTH), kind: text(20), x: number(-1e6, 1e6), z: number(-1e6, 1e6), bottom: number(-1e6, 1e6) },
  { color, inside: text(8), selected: flag }
)

export function parseView(value: unknown): WorkspaceView {
  if (!isRecord(value) || !Array.isArray(value['objects']) || value['objects'].length > MOST_VIEWED) throw new Refusal('Invalid scene')
  const objects = value['objects'].map((entry: unknown): WorkspaceObject => {
    if (!isRecord(entry)) throw new Refusal('Invalid object')
    const { size, ...rest } = entry
    const known = Array.isArray(size) && size.length === 3 && size.every((side) => Number.isFinite(side))
    return { ...(readShape(viewed, rest) as Omit<WorkspaceObject, 'size'>), size: known ? (size as Vec3) : null }
  })
  return { objects, more: whole(0, 1e6).read(value['more'], 'more'), ...(value['sure'] === true ? { sure: true as const } : {}) }
}

/** Finds a command that points at something that isn't there. */
export function checkTargets(commands: WorkspaceCommand[], view: WorkspaceView): void {
  const known = new Set(['selected', 'all', ...view.objects.flatMap(({ ref, name: called }) => [ref, called])])
  for (const [index, command] of commands.entries()) {
    if (command.do === 'create') {
      known.add('new')
      if (command.name) known.add(command.name)
      if (command.ref && view.objects.some(({ ref }) => ref === command.ref)) throw new Refusal(`Command ${index + 1}: "${command.ref}" is taken. Use a new ref, such as n1`)
      if (command.ref) known.add(command.ref)
      continue
    }
    const unknown = command.what.find((ref) => !known.has(ref))
    if (unknown) throw new Refusal(`Command ${index + 1}: there is no "${unknown}". Known: ${[...known].slice(0, 40).join(', ')}`)
    if ('name' in command && command.name) known.add(command.name)
    if (command.do === 'copy') known.add('new')
    if (command.what.includes('selected') && !view.objects.some(({ selected }) => selected)) {
      throw new Refusal(`Command ${index + 1}: nothing is selected`)
    }
  }
}
