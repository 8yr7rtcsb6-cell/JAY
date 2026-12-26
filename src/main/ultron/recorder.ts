import { randomUUID } from 'node:crypto'
import { isProblemKind, ULTRON_LIMITS, type Frame, type Problem, type ProblemKind, type Vital } from '@shared/ultron'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'
import { clean } from './clean'
import { diagnose } from './diagnose'
import type { Trace } from './trace'

const STEPS_KEPT = 25
const SAVE_MS = 500
/** A fault in a loop must not keep JAY busy with writing it down. */
const MOST_PER_MINUTE = 60

export interface Fault {
  kind: ProblemKind
  message: string
  stack?: string
  skill?: { id: string; title: string }
}

export interface Recorder {
  note: (fault: Fault) => void
  /** Something JAY did, by name. */
  step: (name: string) => void
  problems: () => Problem[]
  find: (id: string) => Problem | undefined
  mark: (id: string, state: Problem['state']) => void
  forget: () => void
  /** From here on everything is saved. Until then it waits in memory. */
  attach: (file: JsonFile) => Promise<void>
  onChange: (listener: (problem: Problem | null) => void) => void
  /** Resolves once every error so far is worked out and saved. */
  settled: () => Promise<void>
}

interface Options {
  trace: Trace
  vital: () => Vital | null
  build: string
  now?: () => number
}

/** The same fault has the same text, apart from numbers and names. */
const likeness = ({ kind, message, skill }: Fault, frames: readonly Frame[]): string => {
  const [first] = frames
  return [kind, skill?.id ?? '', message.replace(/\d+/g, '#').replace(/(["'“`]).*?["'”`]/g, '$1').slice(0, 200), first ? `${first.file}:${first.name || first.line}` : ''].join('|')
}

const parse = (value: unknown): Problem | null => {
  if (!isRecord(value) || !isProblemKind(value['kind']) || typeof value['id'] !== 'string' || typeof value['message'] !== 'string' || !Array.isArray(value['frames'])) return null
  // The file is sealed, so whatever has these fields was written below.
  const problem = value as unknown as Problem
  // The rules may have learned something since.
  return { ...problem, diagnosis: diagnose(problem) }
}

/** Collects what goes wrong anywhere in JAY, with what is needed to understand it. */
export function createRecorder({ trace, vital, build, now = Date.now }: Options): Recorder {
  let problems: Problem[] = []
  let steps: string[] = []
  let file: JsonFile | null = null
  let timer: NodeJS.Timeout | undefined
  let writing: Promise<void> = Promise.resolve()
  let working: Promise<void> = Promise.resolve()
  let recent: number[] = []
  const listeners: ((problem: Problem | null) => void)[] = []

  const save = (): void => {
    clearTimeout(timer)
    timer = undefined
    // An error here would be recorded, saved and fail again.
    if (file) writing = file.write({ problems }).catch(() => undefined)
  }
  const changed = (problem: Problem | null): void => {
    timer ??= setTimeout(save, SAVE_MS)
    listeners.forEach((listener) => listener(problem))
  }
  const add = async (fault: Fault, at: number, before: string[], moment: Vital | null): Promise<void> => {
    const frames = await trace(fault.stack ?? '').catch(() => [])
    const { kind, skill } = fault
    const message = clean(fault.message.trim() || 'An error without any text')
    const like = likeness({ ...fault, message }, frames)
    const known = problems.find((problem) => likeness({ kind: problem.kind, message: problem.message, ...(problem.skill ? { skill: problem.skill } : {}) }, problem.frames) === like)
    const problem: Problem = {
      id: known?.id ?? randomUUID(), kind, message, frames,
      count: (known?.count ?? 0) + 1, first: known?.first ?? at, last: at,
      // It was thought to be fixed, and it is back.
      state: known?.state === 'ignored' ? 'ignored' : 'open',
      diagnosis: diagnose({ kind, message, frames }), before, vital: moment, build,
      ...(skill ? { skill } : {})
    }
    problems = [problem, ...problems.filter((entry) => entry !== known)]
    if (problems.length > ULTRON_LIMITS.problems) {
      const oldest = problems.findLastIndex(({ state }) => state !== 'open')
      problems = problems.toSpliced(oldest === -1 ? problems.length - 1 : oldest, 1)
    }
    changed(problem)
  }

  return {
    note(fault) {
      const at = now()
      recent = recent.filter((entry) => at - entry < 60_000)
      if (recent.length >= MOST_PER_MINUTE) return
      recent.push(at)
      const [before, moment] = [steps, vital()]
      working = working.then(() => add(fault, at, before, moment)).catch(() => undefined)
    },
    step(name) {
      // The window asks for some things every few seconds.
      if (steps.at(-1) !== name) steps = [...steps, name].slice(-STEPS_KEPT)
    },
    problems: () => problems,
    find: (id) => problems.find((problem) => problem.id === id),
    mark(id, state) {
      problems = problems.map((problem) => (problem.id === id ? { ...problem, state } : problem))
      changed(null)
    },
    forget() {
      problems = problems.filter(({ state }) => state === 'open')
      changed(null)
    },
    async attach(to) {
      const saved = await to.read()
      const old = isRecord(saved) && Array.isArray(saved['problems']) ? saved['problems'].flatMap((entry) => parse(entry) ?? []) : []
      await working
      problems = [...problems, ...old.filter(({ id }) => !problems.some((entry) => entry.id === id))].slice(0, ULTRON_LIMITS.problems)
      file = to
      changed(null)
    },
    onChange: (listener) => void listeners.push(listener),
    async settled() {
      await working
      save()
      await writing
    }
  }
}
