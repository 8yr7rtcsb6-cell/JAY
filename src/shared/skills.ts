import { flag, isRecord, listOf, oneOf, readShape, Refusal, schemaOf, shape, text } from './fields'

/**
 * Skills that JAY makes for itself. A skill is one module of JavaScript with tests and a card that says
 * what it needs. It runs only inside the sandbox in `main/skills/engine.ts`, never in JAY itself.
 */

export const INPUT_TYPES = ['text', 'number', 'yesno', 'choice', 'file'] as const
export type InputType = (typeof INPUT_TYPES)[number]

export interface SkillInput {
  name: string
  label: string
  type: InputType
  /** Without it the skill can't run. */
  required: boolean
  /** Only for `choice`. */
  choices?: string[]
  /** Fills the form, and JAY's own test run uses it. */
  example?: string
}

/** What a skill is, and everything it may touch. The user approves exactly this. */
export interface SkillCard {
  /** Typed as `/name`. */
  command: string
  title: string
  about: string
  /** How people ask for it. JAY recognises requests by these. */
  examples: string[]
  inputs: SkillInput[]
  /** Websites it may talk to. Nothing else answers it. */
  sites: string[]
  /** Whether it remembers something between two uses. */
  keeps: boolean
  /** npm packages, by name. Which version was used stands in the lock. */
  packages: string[]
}

export const SKILL_LIMITS = {
  /** Repairs of one invention, and all replies of its model together: four steps with one correction each, and the repairs. */
  repairs: 4,
  replies: 12,
  request: 2000,
  source: 60_000,
  inputs: 8,
  sites: 5,
  packages: 5,
  /** With everything the packages need themselves. */
  allPackages: 40,
  versions: 20,
  skills: 100,
  fileBytes: 10 * 1024 * 1024,
  resultFiles: 10,
  resultText: 200_000,
  /** What one skill may remember. */
  saved: 100_000
} as const

/** They belong to JAY itself. */
export const OWN_COMMANDS = ['help', 'build', 'time', 'system', 'models']

const COMMAND = /^[a-z][a-z-]{1,30}[a-z]$/
const INPUT_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/
const SITE = /^(?=.{4,200}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/
const NOT_PUBLIC = /(?:^|\.)(?:local|localhost|internal|lan|home|corp|intranet|test|invalid|example|onion|arpa)$/
export const PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99}$/

export const isSkillSite = (value: unknown): value is string => typeof value === 'string' && SITE.test(value) && !NOT_PUBLIC.test(value)

const INPUT = shape({ name: text(40), label: text(80), type: oneOf(INPUT_TYPES) }, { required: flag, choices: listOf(text(60), 30), example: text(400) })
const CARD = shape({ command: text(32), title: text(60), about: text(300), examples: listOf(text(160), 8) }, { keeps: flag })

const listIn = (value: Record<string, unknown>, name: string, most: number): unknown[] => {
  const list = value[name] ?? []
  if (!Array.isArray(list) || list.length > most) throw new Refusal(`"${name}" has to be a list of at most ${most} entries`)
  return list
}

/** Checks a card from a model, a file or the window. The refusal says what to change. */
export function readCard(value: unknown): SkillCard {
  if (!isRecord(value)) throw new Refusal('The card of the skill has to be an object')
  const { inputs: _inputs, sites: _sites, packages: _packages, ...plain } = value
  const card = readShape(CARD, plain) as { command: string; title: string; about: string; examples: string[]; keeps?: boolean }
  const command = card.command.toLowerCase().replace(/^\//, '').replace(/[\s_]+/g, '-')
  if (!COMMAND.test(command)) throw new Refusal('"command" has to be 3 to 32 small letters and hyphens, such as make-qr-code')
  if (OWN_COMMANDS.includes(command)) throw new Refusal(`"/${command}" belongs to JAY itself, so pick another command`)
  const inputs = listIn(value, 'inputs', SKILL_LIMITS.inputs).map((entry): SkillInput => {
    if (!isRecord(entry)) throw new Refusal('Every entry of "inputs" has to be an object')
    const { example, ...rest } = entry
    // Models like to write a number where a text is asked for.
    const input = readShape(INPUT, { ...rest, ...(entry['type'] === 'file' || example === undefined || example === null || example === '' ? {} : { example: String(example) }) }) as unknown as Omit<SkillInput, 'required'> & { required?: boolean }
    if (!INPUT_NAME.test(input.name)) throw new Refusal(`The input name "${input.name}" has to be one word of letters and digits`)
    if (input.type === 'choice' && !input.choices) throw new Refusal(`The input "${input.name}" is a choice, so it needs "choices"`)
    if (input.type === 'choice' && input.example !== undefined && !input.choices?.includes(input.example)) throw new Refusal(`The example of "${input.name}" has to be one of its choices`)
    if (input.type === 'number' && input.example !== undefined && !Number.isFinite(Number(input.example))) throw new Refusal(`The example of "${input.name}" has to be a number`)
    const { choices, ...others } = input
    return { ...others, required: input.required !== false, ...(input.type === 'choice' && choices ? { choices } : {}) }
  })
  if (new Set(inputs.map(({ name }) => name)).size !== inputs.length) throw new Refusal('Two inputs have the same name')
  const sites = [...new Set(listIn(value, 'sites', SKILL_LIMITS.sites).map((entry) => (typeof entry === 'string' ? entry.toLowerCase().replace(/^https:\/\//, '').replace(/\/.*$/, '') : entry)))].map((site) => {
    if (!isSkillSite(site)) throw new Refusal(`"sites" holds public website names such as api.frankfurter.dev, not ${JSON.stringify(site).slice(0, 80)}`)
    return site
  })
  const packages = [...new Set(listIn(value, 'packages', SKILL_LIMITS.packages))].map((name) => {
    if (typeof name !== 'string' || !PACKAGE.test(name)) throw new Refusal(`"packages" holds npm package names, not ${JSON.stringify(name).slice(0, 80)}`)
    return name
  })
  return { command, title: card.title, about: card.about, examples: card.examples, inputs, sites, keeps: card.keeps === true, packages }
}

/** The JSON schema of a card. `packages` are the only ones that may be picked. */
export function cardSchema(packages: string[]): object {
  const base = schemaOf(CARD, {}) as { properties: object; required: string[] }
  const input = schemaOf(INPUT, {}) as { required: string[] }
  return {
    type: 'object',
    properties: {
      ...base.properties,
      // JAY runs a new skill with its examples, so a model has to give them.
      inputs: { type: 'array', maxItems: SKILL_LIMITS.inputs, items: { ...input, required: [...input.required, 'required', 'example'] } },
      sites: { type: 'array', maxItems: SKILL_LIMITS.sites, items: { type: 'string' } },
      packages: { type: 'array', maxItems: SKILL_LIMITS.packages, items: packages.length > 0 ? { type: 'string', enum: packages } : { type: 'string', maxLength: 0 } }
    },
    required: [...base.required, 'inputs', 'keeps', 'packages', 'sites'],
    additionalProperties: false
  }
}

/** One package exactly as it was used. */
export interface LockedPackage {
  name: string
  version: string
  licence: string
  /** The npm registry's fingerprint of the archive. */
  integrity: string
  bytes: number
  /** Whether the skill asked for it, or another package did. */
  direct: boolean
  /** Known weaknesses that aren't serious enough to refuse it. */
  warnings: string[]
}

export interface TestResult {
  name: string
  ok: boolean
  error?: string
  /** `jay` for the checks every skill has to pass, `skill` for its own tests. */
  by: 'jay' | 'skill'
}

export interface SkillVersion {
  n: number
  at: number
  /** What is different from the version before. */
  note: string
  /** The model that wrote it, or "You". */
  by: string
  card: SkillCard
  source: string
  tests: string
  lock: LockedPackage[]
  results: TestResult[]
  /** Whether the user approved it on this computer. Nothing from a backup is, until they do. */
  approved: boolean
}

export interface Skill {
  id: string
  /** Newest first. */
  versions: SkillVersion[]
  /** The version in use. */
  current: number
  on: boolean
  uses: number
  lastUsed: number | null
}
export const versionOf = (skill: Skill, n = skill.current): SkillVersion | undefined => skill.versions.find((version) => version.n === n)

/** The parts of the work, in order. */
export const STAGES = [
  { id: 'need', name: 'Understand what is missing' },
  { id: 'look', name: 'Look for tools and libraries' },
  { id: 'design', name: 'Design the skill' },
  { id: 'write', name: 'Write the code' },
  { id: 'install', name: 'Fetch packages into isolation' },
  { id: 'test', name: 'Test it in the sandbox' }
] as const
export type StageId = (typeof STAGES)[number]['id']
export interface Stage {
  state: 'waiting' | 'running' | 'done' | 'skipped' | 'failed'
  detail: string
}

/** A package JAY looked at while searching. */
export interface FoundPackage {
  name: string
  version: string
  about: string
  licence: string
  weekly: number
  /** Null when it can be used. */
  refused: string | null
}

export interface Draft {
  card: SkillCard
  source: string
  tests: string
  lock: LockedPackage[]
  results: TestResult[]
  by: string
}

/** One attempt at a new skill or a new version of one. */
export interface Invention {
  id: string
  at: number
  request: string
  /** The skill it improves. Null for a new one. */
  skill: string | null
  state: 'working' | 'ready' | 'failed' | 'stopped' | 'known'
  stages: Record<StageId, Stage>
  /** What is missing, in one sentence. */
  missing: string
  found: FoundPackage[]
  /** How often JAY repaired the code after a test. */
  repairs: number
  draft: Draft | null
  /** Why it ended, when it didn't end well. */
  problem: string | null
  /** For `known`: the skill or ability that does it already. */
  existing: { skill: string | null; name: string; how: string } | null
}

export interface SkillsState {
  skills: Skill[]
  /** Newest first. At most one of them is at work. */
  inventions: Invention[]
}

export type SkillsEvent = { type: 'state'; state: SkillsState } | { type: 'text'; id: string; text: string } | { type: 'invention'; invention: Invention }

export interface InventRequest {
  request: string
  /** The skill to improve. */
  skill: string | null
  model: string
  /** Lets JAY Council work out the approach first. */
  council: import('./council').CouncilSeating | null
  /** Whether JAY may look for packages on npm. */
  packages: boolean
  /** Goes on although JAY can do it already. */
  anyway: boolean
}

/** Code changed by hand, which goes through the same tests. */
export interface EditRequest {
  /** The invention or the skill it started from. */
  from: { invention: string } | { skill: string }
  source: string
  tests: string
  packages: string[]
  sites: string[]
}

export type InputValue = string | number | boolean
export interface RunRequest {
  /** An installed skill, or a draft that is only tried out. */
  what: { skill: string } | { invention: string }
  /** Files are given by the ref that `pick` returned. */
  inputs: Record<string, InputValue>
}
export interface ResultFile {
  ref: string
  name: string
  bytes: number
  /** Small pictures, to show them. */
  picture: string | null
}
export interface SkillRun {
  skill: string | null
  title: string
  text: string
  files: ResultFile[]
  /** The websites it contacted. */
  sites: string[]
  log: string[]
}
export type SkillChange = { type: 'on'; id: string; on: boolean } | { type: 'version'; id: string; n: number } | { type: 'remove'; id: string }
export interface PickedFile {
  ref: string
  name: string
  bytes: number
}
/** A newer version of a package that a skill uses. */
export interface PackageUpdate {
  name: string
  from: string
  to: string
}

/** A skill that fits a message but still needs something, such as a file. */
export interface SkillOffer {
  skill: string
  title: string
  values: Record<string, InputValue>
  /** Why it didn't start, or what went wrong. */
  problem: string
  /** Whether it ran and failed, so it can be improved. */
  failed: boolean
}

/** Something JAY was asked for and can't do yet. */
export interface Gap {
  request: string
  missing: string
}

/** Checks values for a run and turns them into what the skill expects. Files stay refs. */
export function readInputs(card: SkillCard, given: Record<string, unknown>): Record<string, InputValue> {
  const known = new Set(card.inputs.map(({ name }) => name))
  const unknown = Object.keys(given).find((name) => !known.has(name))
  if (unknown !== undefined) throw new Refusal(`${card.title} has no input called "${unknown.slice(0, 40)}"`)
  const values: Record<string, InputValue> = {}
  for (const { name, label, type, required, choices } of card.inputs) {
    const value = given[name]
    if (value === undefined || value === null || value === '') {
      if (required && type !== 'yesno') throw new Refusal(`“${label}” is missing`)
      if (type === 'yesno') values[name] = false
      continue
    }
    if (type === 'number') {
      const number = typeof value === 'string' ? Number(value.replace(',', '.')) : value
      if (typeof number !== 'number' || !Number.isFinite(number)) throw new Refusal(`“${label}” has to be a number`)
      values[name] = number
    } else if (type === 'yesno') values[name] = value === true || value === 'true' || value === 'yes'
    else {
      const line = String(value)
      if (line.length > 50_000) throw new Refusal(`“${label}” is too long`)
      const choice = choices?.find((entry) => entry.toLowerCase() === line.toLowerCase())
      if (type === 'choice' && choice === undefined) throw new Refusal(`“${label}” has to be one of ${choices?.join(', ')}`)
      values[name] = choice ?? line
    }
  }
  return values
}

/** What an approval is about, in the words of the dialog and the page. */
export function permissionsOf({ sites, keeps, inputs }: SkillCard): string[] {
  return [
    sites.length > 0 ? `Send what you give it to ${sites.join(', ')} and read the answers` : 'Work with what you give it, without the internet',
    ...(inputs.some(({ type }) => type === 'file') ? ['Read files that you pick for it, one at a time'] : []),
    ...(keeps ? ['Remember its own data between uses'] : [])
  ]
}
