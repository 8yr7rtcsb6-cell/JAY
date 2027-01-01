import type { CouncilSeating } from './council'

/**
 * ULTRON looks after JAY itself: it watches its health, collects what goes wrong, and prepares repairs of
 * JAY's own code. It never repairs anything without a yes, and never touches the files in `PROTECTED`.
 */

/** What went wrong, by where JAY noticed it. */
export const PROBLEM_KINDS = {
  exception: 'Unexpected error',
  rejection: 'Failed operation',
  operation: 'Request that failed',
  window: 'Error in the window',
  view: 'Part of the window broke',
  'window-gone': 'The window crashed',
  'process-gone': 'A helper program crashed',
  hang: 'The window stopped responding',
  start: 'JAY did not start',
  skill: 'A skill failed',
  logged: 'Warning'
} as const
export type ProblemKind = keyof typeof PROBLEM_KINDS
export const isProblemKind = (value: unknown): value is ProblemKind => typeof value === 'string' && Object.hasOwn(PROBLEM_KINDS, value)
/** After one of these, part of JAY was gone. */
export const CRASHES: readonly ProblemKind[] = ['exception', 'view', 'window-gone', 'hang', 'start']

/** A line of JAY's source that an error went through. */
export interface Frame {
  file: string
  line: number
  name: string
}

/** What the rules make of it, without asking any model. */
export interface Diagnosis {
  /** `known`: the error says so itself. `likely`: it usually means this. */
  sure: 'known' | 'likely' | 'unsure'
  cause: string
  advice: string
  /** Whether changing JAY's code could help at all. */
  code: boolean
}

export interface Vital {
  at: number
  /** Of one processor core, over all of JAY's processes. */
  cpu: number
  /** Megabytes, over all of JAY's processes. */
  memory: number
  /** The longest that JAY kept something waiting, in milliseconds. */
  lag: number
}

export interface Problem {
  id: string
  kind: ProblemKind
  message: string
  /** Where in JAY's own source, innermost first. */
  frames: Frame[]
  count: number
  first: number
  last: number
  state: 'open' | 'fixed' | 'ignored'
  diagnosis: Diagnosis
  /** Set when a skill failed, which the Skill Inventor repairs. */
  skill?: { id: string; title: string }
  /** What JAY was doing before, newest last. Names of actions, never what was in them. */
  before: string[]
  /** How JAY was doing at that moment. */
  vital: Vital | null
  /** Which build it was. */
  build: string
}

export const REPAIR_STAGES = [
  { id: 'investigate', label: 'Investigate' },
  { id: 'write', label: 'Write the repair' },
  { id: 'types', label: 'Check the code' },
  { id: 'before', label: 'Test JAY as it is' },
  { id: 'after', label: 'Test JAY with the repair' },
  { id: 'build', label: 'Build it' },
  { id: 'start', label: 'Start it once' },
  { id: 'backup', label: 'Checkpoint and backup' },
  { id: 'install', label: 'Install and restart' },
  { id: 'watch', label: 'Watch it' }
] as const
export type RepairStageId = (typeof REPAIR_STAGES)[number]['id']
export interface RepairStage {
  state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'
  detail: string
}

export const REPAIR_STATES = {
  investigating: 'Investigating',
  advice: 'No code to change',
  proposed: 'Waits for your approval',
  testing: 'Testing',
  tested: 'Tested, waits for your approval',
  installing: 'Installing',
  watching: 'Installed, being watched',
  working: 'Working',
  failed: 'Didn’t work',
  undone: 'Undone',
  declined: 'Declined',
  stopped: 'Stopped'
} as const
export type RepairState = keyof typeof REPAIR_STATES
export const isRepairState = (value: unknown): value is RepairState => typeof value === 'string' && Object.hasOwn(REPAIR_STATES, value)
/** ULTRON is busy with it. */
export const AT_WORK: readonly RepairState[] = ['investigating', 'testing', 'installing']

/** One place in one file. `find` stands there exactly once. */
export interface Edit {
  file: string
  find: string
  replace: string
}

export interface FailedTest {
  name: string
  error: string
}

export interface TestCount {
  total: number
  passed: number
  /** They worked before the repair and don't any more. */
  broken: FailedTest[]
  /** They can't run in isolation, or failed already. */
  already: number
}

export interface Repair {
  id: string
  at: number
  endedAt: number | null
  problem: string | null
  title: string
  /** What the user said about it. */
  words: string
  model: string
  council: boolean
  state: RepairState
  stages: Record<RepairStageId, RepairStage>
  /** The source files that were read for it. */
  looked: string[]
  cause: string
  explanation: string
  risk: 'low' | 'medium' | 'high'
  edits: Edit[]
  /** A new test that shows the problem. */
  test: { file: string; code: string } | null
  /** The new test failed before the repair and passes with it. */
  proven: boolean
  tests: TestCount | null
  /** Why it stopped. */
  trouble: string
  /** Which try this is for the same problem. */
  attempt: number
  /** The Git commit with everything as it was, or null where there is no Git. */
  checkpoint: string | null
  hasBackup: boolean
  /** Files that were changed since, so undoing left them alone. */
  left: string[]
  log: { at: number; text: string }[]
}

export interface HealthCheck {
  id: string
  label: string
  state: 'good' | 'watch' | 'bad' | 'off'
  detail: string
}

export interface UltronState {
  checks: HealthCheck[]
  vitals: Vital[]
  problems: Problem[]
  repairs: Repair[]
  /** Whether JAY's own code can be repaired here, and why not. */
  bench: { ready: boolean; reason: string }
  recovery: {
    /** Runs without extras, because it failed to start several times. */
    safe: boolean
    /** When the version that a restore would bring back last worked. */
    earlier: number | null
    /** When the version that runs now was found to work. */
    good: number | null
    restartsLeft: number
    /** Something was put back or installed, and only a restart makes it count. */
    needsRestart: boolean
  }
}

/** What JAY did by itself at the start. Everybody may know that. */
export interface RecoveryNote {
  what: 'undone' | 'restored' | 'safe'
  at: number
  from: number | null
}

export interface InvestigateRequest {
  problem: string | null
  words: string
  model: string
  council: CouncilSeating | null
}

/** An error that the window reports about itself. */
export interface WindowReport {
  kind: 'window' | 'view'
  message: string
  stack: string
}

export type UltronEvent = { type: 'state'; state: UltronState } | { type: 'repair'; repair: Repair } | { type: 'text'; text: string }

export const ULTRON_LIMITS = {
  words: 2000,
  /** Replies of the model for one investigation, all steps together. */
  replies: 16,
  /** How often it may look at source before it has to answer. */
  looks: 8,
  /** Corrections of one proposal that doesn't fit or doesn't compile. */
  corrections: 3,
  /** Repairs of the same problem that failed. After that it needs a person. */
  attempts: 3,
  files: 4,
  edits: 8,
  /** Characters that one repair may add. */
  added: 12_000,
  investigateSeconds: 20 * 60,
  typesSeconds: 120,
  testSeconds: 300,
  buildSeconds: 240,
  startSeconds: 60,
  /** How long a new version is watched before it counts as working. */
  watchSeconds: 10 * 60,
  problems: 100,
  repairs: 200
} as const

/**
 * No repair may change these: everything that keeps JAY and the user safe, ULTRON itself, and what decides
 * how repairs are tested. A model that wants to change them gets a refusal, and the user reads why.
 */
export const PROTECTED: readonly { path: string; why: string }[] = [
  { path: 'src/main/security/', why: 'it guards accounts and keys' },
  { path: 'src/main/ultron/', why: 'it is ULTRON itself' },
  { path: 'src/main/computer/', why: 'it guards your files and apps, and its tests can’t run in isolation' },
  { path: 'src/main/skills/', why: 'it keeps skills in their sandbox' },
  { path: 'src/main/forge/', why: 'it guards real machines' },
  { path: 'src/main/media/', why: 'it starts another program, and refuses what JAY doesn’t make' },
  { path: 'src/main/engineering/', why: 'it starts other programs' },
  { path: 'src/main/cad/bodyFile.ts', why: 'it checks stored CAD bodies' },
  { path: 'src/main/cad/client.ts', why: 'it limits the time and memory of the CAD engine' },
  { path: 'src/main/cloud/', why: 'it handles your API keys' },
  { path: 'src/main/sync/', why: 'it handles your online account' },
  { path: 'src/main/account/', why: 'it handles your online account and JAY’s administration' },
  { path: 'src/shared/admin.ts', why: 'it says what JAY’s administrator decided' },
  { path: 'src/shared/plans.ts', why: 'it decides what your plan includes' },
  { path: 'src/main/plan/', why: 'it decides what your plan includes' },
  { path: 'src/main/ipc/', why: 'it checks everything the window asks for' },
  { path: 'src/main/index.ts', why: 'it starts JAY and its protection' },
  { path: 'src/main/home.ts', why: 'it hands out access to everything else' },
  { path: 'src/main/update/', why: 'it decides which new versions of JAY are used' },
  { path: 'src/main/services/resources.ts', why: 'it says which programs that come with JAY are started' },
  { path: 'src/main/window.ts', why: 'it locks down the window' },
  { path: 'src/main/page.ts', why: 'it locks down the window' },
  { path: 'src/preload/', why: 'it decides what the window can reach' },
  { path: 'src/shared/ipc.ts', why: 'it decides what the window can reach' },
  { path: 'src/shared/project.ts', why: 'it says which server JAY trusts with accounts' },
  { path: 'src/shared/online.ts', why: 'it reads what the server says about accounts' },
  { path: 'src/web/', why: 'it guards the web page’s sign-in' },
  { path: 'src/renderer/src/features/door/', why: 'your password goes through it' },
  { path: 'src/shared/security.ts', why: 'it holds the rules for accounts' },
  { path: 'src/shared/ultron.ts', why: 'it is ULTRON itself' },
  { path: 'src/shared/computer.ts', why: 'it holds the rules for your files and apps' },
  { path: 'src/shared/forge.ts', why: 'it holds the rules for real machines' },
  { path: 'src/shared/fields.ts', why: 'it checks what models write' },
  { path: 'src/renderer/src/features/ultron/', why: 'it is ULTRON itself' },
  { path: 'src/renderer/src/stores/ultron.ts', why: 'it is ULTRON itself' },
  { path: 'src/renderer/src/lib/report.ts', why: 'it tells ULTRON what breaks' },
  { path: 'src/renderer/src/components/Boundary.tsx', why: 'it tells ULTRON what breaks' },
  { path: 'src/renderer/src/lib/cameraWords.ts', why: 'it decides which words start the camera' },
  { path: 'src/renderer/src/features/security/', why: 'it asks for passwords' },
  { path: 'src/renderer/index.html', why: 'it locks down the window' }
]
/** Null when a repair may change the file. Paths use forward slashes and start at the project. */
export function whyProtected(path: string): string | null {
  const rule = PROTECTED.find((entry) => (entry.path.endsWith('/') ? path.startsWith(entry.path) : path === entry.path))
  if (rule) return rule.why
  if (/^src\/.+\.(ts|tsx|css)$/.test(path) && !path.split('/').includes('..')) return null
  return 'repairs only change the code in src'
}

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const quote = (code: string): string => `\`\`\`ts\n${code.replaceAll('```', '`` `')}\n\`\`\``

/** Everything about one problem, for people. It can be saved, or filed with a project. */
export function problemReport({ kind, message, frames, count, first, last, diagnosis, before, vital, build }: Problem): string {
  return [
    `# ${PROBLEM_KINDS[kind]}`,
    message,
    `Happened ${count === 1 ? 'once' : `${count} times`}, first ${DAY.format(first)}, last ${DAY.format(last)}, in build ${build}.`,
    `## Likely cause\n${diagnosis.cause}\n\n${diagnosis.advice}`,
    frames.length > 0 && `## Where\n${frames.map(({ file, line, name }) => `- \`${file}:${line}\`${name && ` in ${name}`}`).join('\n')}`,
    vital && `## At that moment\nMemory ${Math.round(vital.memory)} MB, processor ${Math.round(vital.cpu)} %, longest wait ${Math.round(vital.lag)} ms.`,
    before.length > 0 && `## Just before\n${before.map((line) => `- ${line}`).join('\n')}`
  ].filter(Boolean).join('\n\n')
}

export function repairReport(repair: Repair, problem: Problem | undefined): string {
  const { title, at, model, council, state, cause, explanation, edits, test, tests, proven, checkpoint, trouble, attempt } = repair
  return [
    `# ${title}`,
    `Repair of ${DAY.format(at)}, try ${attempt}, written by ${model}${council ? ' with the council' : ''}. **${REPAIR_STATES[state]}.**`,
    trouble && `What stopped it: ${trouble}`,
    cause && `## Cause\n${cause}`,
    explanation && `## Repair\n${explanation}`,
    ...edits.map(({ file, find, replace }) => `### \`${file}\`\nBefore:\n${quote(find)}\nAfter:\n${quote(replace)}`),
    test && `### New test \`${test.file}\`\n${quote(test.code)}`,
    tests && `## Tests\n${tests.passed} of ${tests.total} passed. ${tests.broken.length === 0 ? 'Nothing that worked before broke.' : `${tests.broken.length} broke.`}${tests.already > 0 ? ` ${tests.already} can’t run in isolation or failed already.` : ''}${proven ? ' The new test failed before the repair and passes with it.' : ''}`,
    checkpoint && `Everything as it was before is in the Git commit \`${checkpoint}\`.`,
    problem && problemReport(problem).replace(/^#/gm, '##')
  ].filter(Boolean).join('\n\n')
}
