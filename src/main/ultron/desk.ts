import { randomUUID } from 'node:crypto'
import type { CouncilEvent, CouncilSeating } from '@shared/council'
import { isCloudModel } from '@shared/providers'
import {
  AT_WORK, CRASHES, isRepairState, PROBLEM_KINDS, problemReport, REPAIR_STAGES, repairReport, ULTRON_LIMITS,
  type InvestigateRequest, type Problem, type Repair, type RepairStage, type RepairStageId, type RepairState, type UltronEvent, type UltronState
} from '@shared/ultron'
import type { EventType } from '@shared/security'
import type { ChangedFile, Guard } from '../../../launcher/guard.cjs'
import { ProviderError, type ChatProvider } from '../assistant/providers/types'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'
import type { Bench, TestRun } from './bench'
import type { Checkpoints } from './checkpoint'
import { checkProposal } from './edits'
import { UltronError } from './error'
import { healthChecks, type Health, type Situation } from './health'
import { createInvestigator } from './investigator'
import type { Recorder } from './recorder'
import type { Source } from './source'

const HOUR_MS = 60 * 60_000
const LOG_KEPT = 60

/** What ULTRON needs of whoever is signed in. It is gone when they sign out. */
export interface Helpers {
  provider: Pick<ChatProvider, 'stream' | 'status'>
  council: { run: (id: string, question: string, seating: CouncilSeating, emit: (event: CouncilEvent) => void) => Promise<void>; cancel: (id: string) => void }
  localOnly: () => boolean
  isAdmin: () => boolean
  note: (type: EventType, detail?: string) => void
}

export interface UltronDesk {
  state: () => Promise<UltronState>
  /** Returns the id of the repair that started. */
  investigate: (request: InvestigateRequest) => Promise<string>
  stop: () => void
  /** False when the user said no in the system's dialog. */
  test: (id: string) => Promise<boolean>
  install: (id: string) => Promise<boolean>
  undo: (id: string) => Promise<boolean>
  restore: () => Promise<boolean>
  restart: () => Promise<void>
  decline: (id: string) => Promise<void>
  mark: (problem: string, state: Problem['state']) => void
  forget: () => void
  /** Markdown about a repair or a problem, and a name for it. */
  report: (id: string) => { name: string; text: string }
  /** Null once they signed out. */
  serve: (helpers: Helpers | null) => void
  /** The window is up and works. */
  healthy: () => void
  close: () => void
}

interface Dependencies {
  guard: Guard
  recorder: Recorder
  health: Health
  source: Source
  bench: Bench
  checkpoints: Checkpoints
  file: JsonFile
  /** Why repairs don't work in the way JAY runs now, or null. */
  unable: string | null
  safe: boolean
  freeBytes: () => Promise<number | null>
  window: () => Situation['window']
  /** Asks in a dialog of the operating system. */
  approve: (question: { title: string; detail: string; yes: string }) => Promise<boolean>
  /** Lets the window save, then starts JAY again. */
  restart: () => Promise<void>
  emit: (event: UltronEvent) => void
  now?: () => number
}

const waiting = (): Record<RepairStageId, RepairStage> => Object.fromEntries(REPAIR_STAGES.map(({ id }) => [id, { state: 'waiting', detail: '' }])) as unknown as Record<RepairStageId, RepairStage>
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`
const listFiles = (files: readonly ChangedFile[]): string => files.map(({ path }) => `• ${path}`).join('\n')

const parse = (value: unknown): Repair | null =>
  isRecord(value) && typeof value['id'] === 'string' && isRepairState(value['state']) && isRecord(value['stages']) && Array.isArray(value['edits']) && Array.isArray(value['log'])
    ? (value as unknown as Repair) // The file is sealed, so whatever has these fields was written below.
    : null

/** What worked before and doesn't now. A test that vanished counts too. */
export function compareTests(before: TestRun, after: TestRun): { broken: { name: string; error: string }[]; already: number } {
  const works = new Set(after.passed)
  const broken = before.passed.filter((name) => !works.has(name)).map((name) => ({
    name,
    error: after.failed.find((entry) => entry.name === name)?.error ?? after.failed.find((entry) => name.startsWith(`${entry.name} >`))?.error ?? 'It didn’t run any more.'
  }))
  return { broken, already: after.failed.filter(({ name }) => before.failed.some((entry) => entry.name === name)).length }
}

export async function createUltronDesk(deps: Dependencies): Promise<UltronDesk> {
  const { guard, recorder, health, source, bench, checkpoints, file, unable, safe, approve, restart, emit, now = Date.now } = deps
  const saved = await file.read()
  let repairs = isRecord(saved) && Array.isArray(saved['repairs']) ? saved['repairs'].flatMap((entry) => parse(entry) ?? []) : []
  let helpers: Helpers | null = null
  let controller: AbortController | null = null
  /** The tested build that lies ready, and the source it was made from. A restart makes it worthless. */
  let ready: { id: string; fingerprint: string; files: ChangedFile[] } | null = null
  let needsRestart = false
  let watching: NodeJS.Timeout | undefined
  let writing: Promise<void> = Promise.resolve()

  const save = (): Promise<void> => (writing = file.write({ repairs }).catch((error: unknown) => console.error('[jay] The repair history couldn’t be saved', error)))
  const find = (id: string): Repair => {
    const repair = repairs.find((entry) => entry.id === id)
    if (!repair) throw new UltronError('This repair isn’t there any more.')
    return repair
  }
  const change = (id: string, patch: Partial<Repair>): Repair => {
    const next = { ...find(id), ...patch }
    repairs = repairs.map((entry) => (entry.id === id ? next : entry))
    emit({ type: 'repair', repair: next })
    return next
  }
  const log = (id: string, text: string): void => void change(id, { log: [...find(id).log, { at: now(), text }].slice(-LOG_KEPT) })
  const stage = (id: string, name: RepairStageId, state: RepairStage['state'], detail = ''): void => void change(id, { stages: { ...find(id).stages, [name]: { state, detail } } })
  const end = (id: string, state: RepairState, trouble = ''): void => {
    const stages = Object.fromEntries(Object.entries(find(id).stages).map(([name, entry]) => [name, entry.state === 'running' ? { state: 'failed', detail: entry.detail } : entry])) as Record<RepairStageId, RepairStage>
    change(id, { state, trouble, stages, endedAt: now() })
    if (trouble) log(id, trouble)
    void save()
  }
  const tell = (): void => void state().then((value) => emit({ type: 'state', state: value }), () => undefined)

  const state = async (): Promise<UltronState> => {
    const since = now() - HOUR_MS
    const open = recorder.problems().filter((problem) => problem.state === 'open' && problem.last > since)
    const [freeBytes, missing, ai] = await Promise.all([deps.freeBytes(), unable ?? source.missing(), helpers ? helpers.provider.status().catch(() => null) : null])
    const versions = guard.versions()
    return {
      checks: healthChecks({
        vitals: health.vitals(), open: open.length, crashes: open.filter(({ kind }) => CRASHES.includes(kind)).length, freeBytes,
        ai: ai && { running: ai.online, models: ai.models.length }, window: deps.window(), safe
      }),
      vitals: health.vitals(),
      problems: recorder.problems(),
      repairs,
      bench: { ready: missing === null, reason: missing ?? '' },
      recovery: {
        safe, needsRestart, restartsLeft: guard.restartsLeft(),
        earlier: guard.candidate()?.at ?? null,
        good: versions.find(({ build }) => build === guard.buildNow())?.at ?? null
      }
    }
  }

  const undoNow = (id: string, why: string): void => {
    const left = guard.undo(id)
    needsRestart = true
    clearTimeout(watching)
    const { stages } = change(id, { left })
    change(id, { stages: { ...stages, watch: { state: 'failed', detail: 'Undone' } } })
    end(id, 'undone', `${why}${left.length > 0 ? ` These files were changed since, so they stayed as they are: ${left.join(', ')}.` : ''}`)
    tell()
  }

  // What the last run left behind.
  const { trial, last } = guard.state()
  for (const { id, state: was } of [...repairs]) {
    if (was === 'installing' && guard.hasBackup(id)) {
      // JAY ended while files were being replaced.
      const left = guard.undo(id)
      change(id, { left })
      end(id, 'undone', 'JAY ended while it was installing this, so it put everything back.')
      needsRestart = true
    } else if (AT_WORK.includes(was)) end(id, 'stopped', 'JAY closed in the middle of it.')
    else if (was === 'tested') change(id, { state: 'proposed', stages: { ...find(id).stages, before: { state: 'waiting', detail: '' }, after: { state: 'waiting', detail: '' }, build: { state: 'waiting', detail: '' }, start: { state: 'waiting', detail: '' } } })
    else if (was === 'watching' && last?.what === 'undone' && last.repair === id) {
      change(id, { left: last.left ?? [], stages: { ...find(id).stages, install: { state: 'failed', detail: 'JAY didn’t start with it' } } })
      end(id, 'undone', 'JAY didn’t start properly with this repair, so the launcher put everything back.')
    } else if (was === 'watching' && trial?.repair !== id) end(id, 'undone', 'An earlier version was put back.')
  }

  // A new version that breaks something isn't a repair.
  recorder.onChange((problem) => {
    tell()
    const { trial: current } = guard.state()
    if (!problem) return
    const active = current && repairs.find(({ id, state: is }) => id === current.repair && is === 'watching')
    if (active && problem.last > current.since && (problem.id === active.problem || CRASHES.includes(problem.kind))) {
      undoNow(active.id, problem.id === active.problem ? 'The same problem happened again, so JAY took the repair back.' : `Something else broke (${PROBLEM_KINDS[problem.kind].toLowerCase()}), so JAY took the repair back.`)
      void approve({ title: 'JAY took a repair back', detail: `“${active.title}” didn’t work out. The version from before is back and starts with the next restart.\n\nJAY saves your work first.`, yes: 'Restart now' }).then((yes) => (yes ? restart() : undefined))
      return
    }
    const done = repairs.find(({ problem: about, state: is, trouble }) => about === problem.id && is === 'working' && trouble === '')
    if (done && done.endedAt !== null && problem.last > done.endedAt) change(done.id, { trouble: 'The problem came back later. You can undo this repair, or let JAY investigate again.' })
  })

  const isBusy = (): boolean => repairs.some(({ state: is }) => AT_WORK.includes(is))
  const needBench = async (): Promise<void> => {
    const missing = unable ?? (await source.missing())
    if (missing) throw new UltronError(missing)
  }
  const needAdmin = (): Helpers => {
    if (!helpers?.isAdmin()) throw new UltronError('Only an administrator of JAY can do that.')
    return helpers
  }
  /** One long job at a time. Whatever happens in it ends up in the history. */
  const work = (id: string, seconds: number, run: (signal: AbortSignal) => Promise<void>): void => {
    const own = new AbortController()
    controller = own
    let late = false
    const timer = setTimeout(() => {
      late = true
      own.abort(new UltronError('Too slow'))
    }, seconds * 1000)
    void run(own.signal)
      .catch((error: unknown) => {
        if (late) return end(id, 'failed', `This took longer than ${Math.round(seconds / 60)} minutes, so JAY stopped it.`)
        if (own.signal.aborted) return end(id, 'stopped')
        if (error instanceof UltronError || error instanceof ProviderError) return end(id, 'failed', error.message)
        console.error('[jay] A repair could not go on', error)
        end(id, 'failed', 'Something in ULTRON itself went wrong. Nothing of JAY was changed.')
      })
      .finally(() => {
        clearTimeout(timer)
        if (controller === own) controller = null
        void save()
        tell()
      })
  }

  return {
    state,
    async investigate({ problem: about, words, model, council }) {
      const { provider, council: seats, localOnly } = needAdmin()
      await needBench()
      if (isBusy()) throw new UltronError('ULTRON is still busy with another repair.')
      if (guard.state().trial) throw new UltronError('The last repair is still being watched. Wait until that is over, or undo it.')
      if (localOnly() && isCloudModel(model)) throw new UltronError('Local-only mode is on, so choose a model on this computer.')
      const problem = about === null ? null : (recorder.find(about) ?? null)
      if (about !== null && !problem) throw new UltronError('This problem isn’t there any more.')
      if (!problem && !words) throw new UltronError('Describe what is wrong.')
      if (problem?.skill) throw new UltronError('This fault is in a skill. The Skill Inventor mends those.')
      const before = repairs.filter((entry) => (problem ? entry.problem === problem.id : entry.problem === null && entry.words === words) && entry.edits.length > 0 && ['failed', 'undone'].includes(entry.state))
      if (before.length >= ULTRON_LIMITS.attempts) throw new UltronError(`${ULTRON_LIMITS.attempts} repairs of this already failed, so JAY stops here. Save the report and show it to somebody who knows JAY’s code.`)
      const [previous] = before
      const id = randomUUID()
      const repair: Repair = {
        id, at: now(), endedAt: null, problem: about, title: (problem?.message ?? words).split('\n')[0]?.slice(0, 100) ?? '', words, model, council: council !== null,
        state: 'investigating', stages: waiting(), looked: [], cause: '', explanation: '', risk: 'medium', edits: [], test: null, proven: false, tests: null, trouble: '',
        attempt: before.length + 1, checkpoint: null, hasBackup: false, left: [], log: []
      }
      repairs = [repair, ...repairs]
      for (const old of repairs.splice(ULTRON_LIMITS.repairs)) guard.dropBackup(old.id)
      ready = null
      stage(id, 'investigate', 'running', 'Reading the code')
      const investigator = createInvestigator({ provider, source, council: seats, packages: source.packages })
      work(id, ULTRON_LIMITS.investigateSeconds, async (signal) => {
        const outcome = await investigator.investigate(
          { problem, words, model, council, earlier: previous ? { edits: previous.edits, trouble: previous.trouble, broken: previous.tests?.broken ?? [] } : null },
          async ({ files }) => {
            stage(id, 'types', 'running', 'In a copy of JAY')
            await bench.prepare(signal)
            await bench.apply(files)
            const wrong = await bench.types(signal)
            stage(id, 'types', wrong ? 'failed' : 'done', wrong ? 'It doesn’t compile yet' : 'It compiles')
            return wrong
          },
          {
            looking: (detail) => stage(id, 'investigate', 'running', detail),
            looked: (name) => { if (!find(id).looked.includes(name)) change(id, { looked: [...find(id).looked, name] }) },
            found: (cause, code) => {
              change(id, { cause })
              stage(id, 'investigate', 'done', `${plural(find(id).looked.length, 'file')} read`)
              if (code) stage(id, 'write', 'running')
            },
            text: (text) => emit({ type: 'text', text }),
            log: (line) => log(id, line)
          },
          signal
        )
        if (!outcome.proposal) return end(id, 'advice')
        const { proposal, checked } = outcome
        change(id, { title: proposal.title, explanation: proposal.explanation, risk: proposal.risk, edits: checked.edits, test: proposal.test, state: 'proposed' })
        stage(id, 'write', 'done', plural(checked.files.length, 'file'))
        log(id, 'A repair is ready to be looked at')
      })
      return id
    },
    stop: () => controller?.abort(),

    async test(id) {
      const { note } = needAdmin()
      await needBench()
      const repair = find(id)
      if (repair.state !== 'proposed') throw new UltronError('This repair can’t be tested now.')
      if (isBusy()) throw new UltronError('ULTRON is still busy with another repair.')
      // From here on it is about the files as they are now, not as they were when the model read them.
      const checked = await checkProposal(repair, source.read, await source.packages()).catch(() => { throw new UltronError('JAY’s code has changed since this repair was written, so it doesn’t fit any more. Investigate again.') })
      const yes = await approve({
        title: `Test the repair “${repair.title}”?`,
        detail: `A model wrote this code, so read it first. JAY makes a copy of itself and runs all its tests there, without network and without access to your files. Then it starts the copy once, hidden and with an empty account.\n\nIt changes:\n${listFiles(checked.files)}\n\nYour JAY stays as it is.`,
        yes: 'Test it'
      })
      if (!yes || find(id).state !== 'proposed' || isBusy()) return false
      note('repair-tested', repair.title)
      ready = null
      change(id, { state: 'testing', trouble: '', endedAt: null })
      log(id, 'You approved the test')
      work(id, ULTRON_LIMITS.testSeconds * 3 + ULTRON_LIMITS.buildSeconds + ULTRON_LIMITS.startSeconds + ULTRON_LIMITS.typesSeconds * 2, async (stop) => {
        const fingerprint = await source.fingerprint()
        await bench.prepare(stop)
        const { test } = repair
        stage(id, 'before', 'running', 'All tests, without the repair')
        if (test) await bench.apply([{ path: test.file, text: test.code }])
        const before = await bench.tests(stop)
        stage(id, 'before', 'done', `${before.passed.length} pass${before.failed.length > 0 ? `, ${before.failed.length} can’t run here or fail already` : ''}`)

        stage(id, 'after', 'running', 'All tests, with the repair')
        await bench.apply(checked.files)
        const wrong = await bench.types(stop)
        if (wrong) throw new UltronError(`It doesn’t compile any more. ${wrong.slice(0, 500)}`)
        let after = await bench.tests(stop)
        let { broken, already } = compareTests(before, after)
        if (broken.length > 0) {
          // On a busy computer a test may only have been too slow. What fails twice is broken.
          stage(id, 'after', 'running', `${plural(broken.length, 'test')} failed, so all of them run once more`)
          log(id, `Failed at first: ${broken.slice(0, 5).map(({ name }) => name).join(', ')}`)
          const failed = new Set(broken.map(({ name }) => name))
          after = await bench.tests(stop)
          ;({ broken, already } = compareTests(before, after))
          // A test that only fails now had passed a moment ago.
          broken = broken.filter(({ name }) => failed.has(name))
        }
        const own = test ? `${test.file.split('/').at(-1) ?? ''}` : ''
        const ofTest = (run: { name: string }[]): boolean => run.some(({ name }) => name === own || name.startsWith(`${own} >`))
        const passes = test !== null && !ofTest(after.failed) && after.passed.some((name) => name.startsWith(`${own} >`))
        const mine = test && !passes ? after.failed.filter(({ name }) => (name === own || name.startsWith(`${own} >`)) && !broken.some((entry) => entry.name === name)) : []
        const all = [...broken, ...mine]
        change(id, { proven: passes && ofTest(before.failed), tests: { total: after.passed.length + after.failed.length, passed: after.passed.length, broken: all.slice(0, 20), already: Math.max(0, already - mine.length) } })
        if (all.length > 0) {
          stage(id, 'after', 'failed', broken.length > 0 ? `${plural(broken.length, 'test')} broke` : 'The new test doesn’t pass')
          return end(id, 'failed', broken.length > 0 ? `${plural(broken.length, 'test')} that worked before ${broken.length === 1 ? 'fails' : 'fail'} with this repair. Nothing of your JAY was changed.` : 'Its own test still fails, so it doesn’t repair the fault. Nothing of your JAY was changed.')
        }
        stage(id, 'after', 'done', `${after.passed.length} pass, nothing broke`)

        stage(id, 'build', 'running')
        const unbuilt = await bench.build(stop)
        if (unbuilt) {
          stage(id, 'build', 'failed')
          return end(id, 'failed', `It couldn’t be built. ${unbuilt.slice(-500)}`)
        }
        stage(id, 'build', 'done')

        stage(id, 'start', 'running')
        const stuck = await bench.start(stop)
        if (stuck) {
          stage(id, 'start', 'failed')
          return end(id, 'failed', `JAY doesn’t start with this repair. ${stuck}`)
        }
        stage(id, 'start', 'done', 'Its window came up')
        if ((await source.fingerprint()) !== fingerprint) throw new UltronError('JAY’s code changed while it was tested, so the result means nothing. Investigate again.')
        ready = { id, fingerprint, files: checked.files }
        change(id, { state: 'tested' })
        log(id, 'All tests are done')
      })
      return true
    },

    async install(id) {
      const { note } = needAdmin()
      await needBench()
      const repair = find(id)
      if (repair.state !== 'tested' || ready?.id !== id || isBusy()) throw new UltronError('This repair has to be tested first.')
      const { files, fingerprint } = ready
      const yes = await approve({
        title: `Install “${repair.title}” and restart JAY?`,
        detail: `This changes JAY’s own code:\n${listFiles(files)}\n\n${repair.tests ? `${repair.tests.passed} tests pass, and nothing that worked before broke. ` : ''}${repair.proven ? 'Its own test shows that the fault is gone. ' : 'No test shows that the fault is gone, so watch whether it comes back. '}JAY first saves everything as it is, and goes back by itself if it doesn’t start or something breaks in the first ${ULTRON_LIMITS.watchSeconds / 60} minutes.`,
        yes: 'Install and restart'
      })
      if (!yes || find(id).state !== 'tested') return false
      if ((await source.fingerprint()) !== fingerprint) {
        ready = null
        change(id, { state: 'proposed' })
        throw new UltronError('JAY’s code has changed since the test. Test the repair again.')
      }
      change(id, { state: 'installing' })
      await save()
      const { signal } = new AbortController()
      try {
        stage(id, 'backup', 'running')
        const checkpoint = await checkpoints.make(id, 'before', `ULTRON: before “${repair.title}”`, signal).catch(() => null)
        guard.backUp(id, files, bench.out)
        change(id, { checkpoint, hasBackup: true })
        stage(id, 'backup', 'done', checkpoint ? `Git commit ${checkpoint}, and a copy of the files` : 'A copy of the files. There is no Git here')
        stage(id, 'install', 'running')
        guard.install(id, files, bench.out)
        await checkpoints.make(id, 'after', `ULTRON: ${repair.title}`, signal).catch(() => null)
      } catch (error) {
        console.error('[jay] A repair could not be installed', error)
        if (guard.hasBackup(id)) guard.undo(id)
        stage(id, 'install', 'failed')
        end(id, 'failed', 'It couldn’t be installed, so JAY put everything back. Check that there’s room on the disk.')
        return false
      }
      stage(id, 'install', 'done', 'Installed')
      stage(id, 'watch', 'running', 'Starts with the next start')
      change(id, { state: 'watching' })
      log(id, 'You approved it, and it was installed')
      note('repair-installed', repair.title)
      ready = null
      needsRestart = true
      await save()
      await bench.remove().catch(() => undefined)
      await restart()
      return true
    },

    async undo(id) {
      const { note } = needAdmin()
      const repair = find(id)
      if (!repair.hasBackup || !guard.hasBackup(id) || !['watching', 'working'].includes(repair.state)) throw new UltronError('There is nothing to undo.')
      if (isBusy()) throw new UltronError('ULTRON is still busy with another repair.')
      const yes = await approve({ title: `Undo “${repair.title}” and restart JAY?`, detail: 'The files it changed go back to what they were, and so does the build. Files that were changed again since stay as they are.\n\nYour own work in JAY isn’t touched.', yes: 'Undo and restart' })
      if (!yes) return false
      undoNow(id, 'You took it back.')
      note('repair-undone', repair.title)
      await save()
      await restart()
      return true
    },
    async restore() {
      const { note } = needAdmin()
      const to = guard.candidate()
      if (!to) throw new UltronError('There is no other version that is known to work.')
      if (isBusy()) throw new UltronError('ULTRON is still busy with a repair.')
      const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' }).format(to.at)
      const yes = await approve({ title: 'Go back to the last working version?', detail: `JAY goes back to the build that worked on ${when} and restarts. Your own work isn’t touched.\n\nThe source stays as it is. If the fault is in there, the next “npm run build” or “npm start” brings it back.`, yes: 'Go back and restart' })
      if (!yes) return false
      const { trial: current } = guard.state()
      if (current) undoNow(current.repair, 'An earlier version was put back.')
      if (guard.restore() === null && !current) return false
      note('version-restored')
      await save()
      await restart()
      return true
    },
    async restart() {
      needAdmin()
      if (isBusy()) throw new UltronError('Stop the repair first.')
      await restart()
    },
    async decline(id) {
      needAdmin()
      const { state: is } = find(id)
      if (is !== 'proposed' && is !== 'tested') throw new UltronError('There is nothing to decline.')
      if (ready?.id === id) ready = null
      end(id, 'declined')
      await writing
    },
    mark(id, next) {
      needAdmin()
      recorder.mark(id, next)
    },
    forget() {
      needAdmin()
      recorder.forget()
    },
    report(id) {
      needAdmin()
      const repair = repairs.find((entry) => entry.id === id)
      const problem = recorder.find(repair?.problem ?? id)
      if (!repair && !problem) throw new UltronError('There is nothing to report.')
      return { name: `JAY ${repair ? 'repair' : 'problem'} ${new Date(repair?.at ?? problem?.last ?? 0).toISOString().slice(0, 10)}`, text: repair ? repairReport(repair, problem) : problem ? problemReport(problem) : '' }
    },
    serve(next) {
      // Without anybody signed in there is no model to ask, and nobody to say yes.
      if (!next) controller?.abort()
      helpers = next
    },
    healthy() {
      guard.healthy()
      const { trial: current } = guard.state()
      if (!current) return tell()
      const active = repairs.find(({ id }) => id === current.repair)
      if (active) stage(active.id, 'watch', 'running', `JAY started with it. It counts as working after ${ULTRON_LIMITS.watchSeconds / 60} minutes without trouble`)
      watching = setTimeout(() => {
        guard.endTrial()
        const done = repairs.find(({ id, state: is }) => id === current.repair && is === 'watching')
        if (!done) return
        stage(done.id, 'watch', 'done', 'No trouble')
        end(done.id, 'working')
        if (done.problem) recorder.mark(done.problem, 'fixed')
        else tell()
      }, ULTRON_LIMITS.watchSeconds * 1000)
    },
    close() {
      controller?.abort()
      clearTimeout(watching)
    }
  }
}
