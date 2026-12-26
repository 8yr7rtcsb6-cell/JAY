import { isRecord, listOf, oneOf, readShape, Refusal, schemaOf, shape, text, whole, type ReadShape } from './fields'

/** What JAY can do on the computer. This list is everything: there is no command line, no script, no way to delete. */

export const FILE_KINDS = ['pdf', 'document', 'spreadsheet', 'presentation', 'picture', 'video', 'music', 'model', 'any'] as const
export type FileKind = (typeof FILE_KINDS)[number]
export const REPEATS = ['never', 'daily', 'weekdays', 'weekly'] as const
export type Repeat = (typeof REPEATS)[number]

/** The furthest a reminder can be away, in minutes. */
const FIVE_YEARS = 5 * 366 * 24 * 60
const file = text(200)

/** Steps hold words, never paths or programs. The main process looks up what they mean. */
export const STEPS = {
  open_app: shape({ app: text(80) }, {}),
  find_files: shape({ kind: oneOf(FILE_KINDS) }, { words: text(120) }),
  open_file: shape({ file }, {}),
  show_file: shape({ file }, {}),
  read_file: shape({ file }, {}),
  open_website: shape({ address: text(1000) }, {}),
  search_web: shape({ words: text(200) }, {}),
  create_folder: shape({ name: text(80) }, { inside: text(120), parts: listOf(text(60), 12) }),
  rename_file: shape({ file, name: text(120) }, {}),
  move_file: shape({ file, to: text(120) }, {}),
  set_reminder: shape({ text: text(200) }, { at: text(16), minutes: whole(1, FIVE_YEARS), repeat: oneOf(REPEATS) })
}
export type StepName = keyof typeof STEPS
export type Step = { [Name in StepName]: { do: Name } & ReadShape<(typeof STEPS)[Name]> }[StepName]

export const MOST_STEPS = 5
export type Ask = { answer: 'do'; steps: Step[] } | { answer: 'unclear'; question: string } | { answer: 'chat' }

const isStepName = (value: unknown): value is StepName => typeof value === 'string' && Object.hasOwn(STEPS, value)

export function parseStep(value: unknown): Step {
  if (!isRecord(value) || !isStepName(value['do'])) throw new Refusal(`"do" has to be one of ${Object.keys(STEPS).join(', ')}`)
  const { do: name, ...fields } = value
  return { do: name, ...readShape(STEPS[name], fields) } as Step
}

/** The one gate for what a model wrote. Anything that isn't in the list above is refused. */
export function parseAsk(value: unknown): Ask {
  if (!isRecord(value)) throw new Refusal('The answer has to be a JSON object')
  if (value['answer'] === 'chat') return { answer: 'chat' }
  if (value['answer'] === 'unclear') return { answer: 'unclear', question: text(300).read(value['question'], 'question') }
  if (value['answer'] !== 'do') throw new Refusal('"answer" has to be do, unclear or chat')
  const { steps } = value
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MOST_STEPS) throw new Refusal(`"steps" has to be a list of 1 to ${MOST_STEPS}`)
  const parsed = steps.map(parseStep)
  // The model that reads it answers afterwards, so nothing can follow, least of all because of what it says.
  if (parsed.length > 1 && parsed.some((step) => step.do === 'read_file')) throw new Refusal('"read_file" has to be the only step')
  return { answer: 'do', steps: parsed }
}

export function askSchema(): object {
  const answer = (kind: Ask['answer'], properties: object): object => ({
    type: 'object',
    properties: { analysis: { type: 'string', maxLength: 300 }, answer: { type: 'string', enum: [kind] }, ...properties },
    required: ['analysis', 'answer', ...Object.keys(properties)],
    additionalProperties: false
  })
  return {
    anyOf: [
      answer('do', { steps: { type: 'array', minItems: 1, maxItems: MOST_STEPS, items: { anyOf: Object.entries(STEPS).map(([name, fields]) => schemaOf(fields, { do: name })) } } }),
      answer('unclear', { question: text(300).schema }),
      answer('chat', {})
    ]
  }
}

export const LEVELS = ['off', 'ask', 'allow'] as const
export type Level = (typeof LEVELS)[number]

/** `most` is as far as people can go. What shows, changes or opens something of theirs always asks. */
export const PERMISSIONS = {
  apps: { label: 'Open applications', hint: 'Only those you approved, and never with instructions for them.', levels: ['off', 'ask', 'allow'], start: 'ask' },
  find: { label: 'Find files', hint: 'By name, in the folders you approved.', levels: ['off', 'allow'], start: 'allow' },
  read: { label: 'Read documents', hint: '“Without asking” counts for models on this computer. Any other model asks every time.', levels: ['off', 'ask', 'allow'], start: 'ask' },
  open: { label: 'Open files', hint: 'In their usual application. JAY never opens programs or scripts this way.', levels: ['off', 'ask'], start: 'ask' },
  websites: { label: 'Open websites', hint: 'In your browser. “Without asking” counts for the websites on your list.', levels: ['off', 'ask', 'allow'], start: 'ask' },
  folders: { label: 'Create folders', hint: 'In approved folders where JAY may make changes.', levels: ['off', 'ask', 'allow'], start: 'ask' },
  organise: { label: 'Rename and move files', hint: 'Always asks twice, never replaces a file, and can be undone.', levels: ['off', 'ask'], start: 'ask' },
  reminders: { label: 'Set reminders', hint: 'They stay on this computer.', levels: ['off', 'ask', 'allow'], start: 'allow' },
  screen: { label: 'See your screen', hint: 'Only a screen or window you pick, and only as a picture with a message.', levels: ['off', 'ask'], start: 'off' }
} as const satisfies Record<string, { label: string; hint: string; levels: readonly Level[]; start: Level }>
export type PermissionId = keyof typeof PERMISSIONS
export type Permissions = Record<PermissionId, Level>
export const PERMISSION_IDS = Object.keys(PERMISSIONS) as PermissionId[]
export const DEFAULT_PERMISSIONS = Object.fromEntries(PERMISSION_IDS.map((id) => [id, PERMISSIONS[id].start])) as Permissions
export const canBe = (id: PermissionId, level: unknown): level is Level => PERMISSIONS[id].levels.some((entry) => entry === level)

export const PERMISSION_OF: Record<StepName, PermissionId> = {
  open_app: 'apps', find_files: 'find', open_file: 'open', show_file: 'find', read_file: 'read', open_website: 'websites', search_web: 'websites',
  create_folder: 'folders', rename_file: 'organise', move_file: 'organise', set_reminder: 'reminders'
}

export interface ApprovedApp {
  id: string
  name: string
}
export interface InstalledApp extends ApprovedApp {
  approved: boolean
}
export interface ApprovedFolder {
  id: string
  name: string
  /** For people to read. The window never sends a path back. */
  path: string
  /** Whether JAY may create, rename and move in there. */
  change: boolean
  missing: boolean
}
export interface Reminder {
  id: string
  text: string
  at: number
  repeat: Repeat
  /** Its time has come, and nobody said "done" yet. */
  due: boolean
}

export interface ComputerState {
  paused: boolean
  permissions: Permissions
  apps: ApprovedApp[]
  folders: ApprovedFolder[]
  sites: string[]
  reminders: Reminder[]
  sharing: Sharing | null
}

export type ComputerChange =
  | { type: 'pause'; paused: boolean }
  | { type: 'permission'; id: PermissionId; level: Level }
  | { type: 'approve-app'; id: string }
  | { type: 'remove-app'; id: string }
  | { type: 'folder'; id: string; change: boolean }
  | { type: 'remove-folder'; id: string }
  | { type: 'add-site'; site: string }
  | { type: 'remove-site'; site: string }
  | { type: 'remove-reminder'; id: string }
  | { type: 'finish-reminder'; id: string }
  /** Shows it again in ten minutes. */
  | { type: 'snooze-reminder'; id: string }

/** A file JAY found. `ref` stands for it until JAY closes, so the window never handles paths. */
export interface FoundFile {
  ref: string
  name: string
  /** The approved folder and what is below it. */
  place: string
  changed: number
  bytes: number
  readable: boolean
}

export const MAX_DOCUMENTS = 5

/** A document the user picked or allowed, ready to go to a model. */
export interface DocumentInfo {
  ref: string
  name: string
}

export interface StepView {
  do: StepName
  /** What will happen, with the real target that JAY looked up. */
  line: string
  detail?: string
  state: 'waiting' | 'done' | 'failed'
}

export interface Task {
  id: string
  /** `open` waits for a click. */
  state: 'open' | 'done' | 'failed' | 'declined'
  steps: StepView[]
  found: FoundFile[]
  /** A document to read. `ask` is false when a model on this computer may go ahead. */
  read: (DocumentInfo & { ask: boolean }) | null
  /** What to say. */
  text: string
}

export type FileAction = 'open' | 'show'

/** A screen or window that JAY takes a fresh picture of with every message, until this time. */
export interface Sharing {
  name: string
  until: number
}
export const SHARE_MINUTES = 15

export interface ScreenSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  /** Base64 JPEG. */
  preview: string
}

export interface ScreenPicture {
  name: string
  /** Base64 JPEG. */
  data: string
  width: number
  height: number
}

export const OUTCOMES = ['started', 'done', 'failed', 'declined', 'blocked'] as const
export type Outcome = (typeof OUTCOMES)[number]
export interface Activity {
  id: string
  at: number
  permission: PermissionId | null
  text: string
  outcome: Outcome
  /** Who asked for it: words the user wrote or said, a model that read them, or a click. */
  by: string
  undo: boolean
  note?: string
}

export interface ComputerEvent {
  type: 'state'
  state: ComputerState
}
export type ComputerReply<T> = { ok: true; value: T } | { ok: false; message: string }

const SITE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
export const isSite = (value: unknown): value is string => typeof value === 'string' && value.length <= 253 && SITE.test(value)

/** Turns what somebody typed into an address for the browser. Throws a Refusal for anything but a public website. */
export function websiteFrom(words: string): URL {
  const typed = words.trim()
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw new Refusal(`“${typed.slice(0, 80)}” isn’t a web address`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Refusal('JAY only opens web addresses that start with http or https')
  if (url.username || url.password) throw new Refusal('That address contains a user name or password, which is a common trick. JAY doesn’t open those')
  // Numbers and names without a dot lead to routers and other devices at home.
  if (!isSite(url.hostname) || /\.(?:local|internal|lan|home|localhost)$/.test(url.hostname)) throw new Refusal('JAY only opens public websites, not devices on your own network')
  return url
}
export const siteOf = ({ hostname }: URL): string => hostname.replace(/^www\./, '')
export const isApprovedSite = (url: URL, sites: string[]): boolean => sites.some((site) => url.hostname === site || url.hostname.endsWith(`.${site}`))
