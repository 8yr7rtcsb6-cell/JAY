import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { isCloudModel } from '@shared/providers'
import { permissionsOf, readCard, readInputs, SKILL_LIMITS, versionOf, type EditRequest, type InputValue, type Invention, type InventRequest, type LockedPackage, type PackageUpdate, type PickedFile, type RunRequest, type Skill, type SkillCard, type SkillChange, type SkillRun, type SkillsEvent, type SkillsState, type SkillVersion } from '@shared/skills'
import type { EventType } from '@shared/security'
import type { Sandbox } from './client'
import { SkillError } from './error'
import { checkFile, type CheckedFile } from './files'
import { freeCommand, type Finished, type Inventor, type Watcher } from './inventor'
import type { Npm } from './npm'
import { usableOf, type Usable } from './router'
import type { SkillStore } from './store'
import { createSkillWeb, type Send } from './web'

const RUN_SECONDS = 60
const MOST_RUNS = 3
const TEXT_EVERY_MS = 100
/** Files that skills made or the user picked. They live in memory until they are saved or pushed out. */
const MOST_FILES = 40

interface Question {
  title: string
  detail: string
  yes: string
}
interface Dependencies {
  store: SkillStore
  inventor: Inventor
  npm: Npm
  sandbox: Sandbox
  send: Send
  localOnly: () => boolean
  /** A dialog of the operating system. Nothing in the window, and nothing a model writes, can press its buttons. */
  approve: (question: Question) => Promise<boolean>
  system: {
    pickFile: () => Promise<{ path: string; bytes: Uint8Array } | null>
    saveFile: (name: string, bytes: Uint8Array) => Promise<boolean>
  }
  note: (type: EventType) => void
  /** An installed skill failed. ULTRON keeps count. */
  onFault?: (skill: { id: string; title: string }, message: string) => void
  emit: (event: SkillsEvent) => void
  now: () => number
}

export interface SkillsDesk {
  state: () => SkillsState
  /** Starts and returns the id. How it goes on comes as events. */
  invent: (request: InventRequest) => string
  edit: (request: EditRequest) => string
  /** Tests a skill with the newest versions of its packages. */
  update: (id: string) => string
  stop: () => void
  discard: (id: string) => Promise<void>
  /** Null when the user said no. Otherwise the id of the skill. */
  install: (invention: string) => Promise<string | null>
  /** False when the user said no. */
  change: (change: SkillChange) => Promise<boolean>
  updates: (id: string) => Promise<PackageUpdate[]>
  run: (request: RunRequest, signal?: AbortSignal) => Promise<SkillRun>
  pick: () => Promise<PickedFile | null>
  save: (ref: string) => Promise<boolean>
  /** Skills that are switched on. */
  usable: () => Usable[]
  cancelAll: () => void
}

const sizeOf = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const bullets = (lines: string[]): string => lines.map((line) => `•  ${line}`).join('\n')

/** What the user agrees to, written by JAY from the card. The title is the only part a model wrote. */
export function questionFor(card: SkillCard, lock: LockedPackage[], before: SkillCard | null, tests: number): Question {
  const added = before ? card.sites.filter((site) => !before.sites.includes(site)) : []
  const direct = lock.filter((entry) => entry.direct)
  const others = lock.length - direct.length
  return {
    title: before ? `Install the new version of “${before.title}”?` : `Install the skill “${card.title}”?`,
    detail: [
      `${before ? 'It' : 'JAY wrote its code. It runs only in a sandbox, without access to your files, your keys, other programs or devices. It'} may:\n${bullets(permissionsOf(card))}`,
      added.length > 0 && `New in this version: it contacts ${added.join(', ')}.`,
      lock.length > 0 && `Open-source packages from npm (${sizeOf(lock.reduce((sum, { bytes }) => sum + bytes, 0))}):\n${bullets(direct.map(({ name, version, licence }) => `${name} ${version}, ${licence}`))}${others > 0 ? `\nand ${others} more that ${others === 1 ? 'it needs' : 'they need'}` : ''}`,
      `${tests} tests passed. They can’t prove that every result is right, so check the first ones yourself.`
    ].filter(Boolean).join('\n\n'),
    yes: before ? 'Install the update' : 'Install it'
  }
}

export function createSkillsDesk({ store, inventor, npm, sandbox, send, localOnly, approve, system, note, onFault, emit, now }: Dependencies): SkillsDesk {
  let work: { id: string; controller: AbortController; invention: Invention } | null = null
  const files = new Map<string, CheckedFile>()
  const runs = new Set<AbortController>()
  /** Drafts the user let onto their websites, to try them. */
  const trusted = new Set<string>()
  /** Skills that remember something run one after the other, so nothing gets lost. */
  const queues = new Map<string, Promise<unknown>>()

  const state = (): SkillsState => {
    const kept = store.inventions()
    return { skills: store.skills(), inventions: work ? [work.invention, ...kept.filter(({ id }) => id !== work?.id)] : kept }
  }
  const tell = (): void => emit({ type: 'state', state: state() })
  const skillOf = (id: string): Skill => {
    const skill = store.skills().find((entry) => entry.id === id)
    if (!skill) throw new SkillError('This skill isn’t there any more.')
    return skill
  }
  const currentOf = (skill: Skill): SkillVersion => {
    const version = versionOf(skill)
    if (!version) throw new SkillError('This version isn’t there any more.')
    return version
  }
  const inventionOf = (id: string): Invention => {
    const invention = store.inventions().find((entry) => entry.id === id)
    if (!invention) throw new SkillError('This draft isn’t there any more.')
    return invention
  }
  const keep = (file: CheckedFile): string => {
    const ref = randomUUID()
    files.set(ref, file)
    for (const old of [...files.keys()].slice(0, -MOST_FILES)) files.delete(old)
    return ref
  }

  /** Versions from a backup were never approved here, so they ask first. */
  const mayRun = async ({ approved, card, lock, results }: SkillVersion): Promise<boolean> => approved || approve(questionFor(card, lock, null, results.length))
  const approvedIn = (skill: Skill, n: number): Skill => ({ ...skill, versions: skill.versions.map((version) => (version.n === n ? { ...version, approved: true } : version)) })

  /** One at a time, because a local model has enough to do with one. */
  function begin(start: (watch: Watcher, signal: AbortSignal) => Promise<Finished>): string {
    if (work) throw new SkillError('JAY is still working on another skill. Stop it first, or wait until it is done.')
    const controller = new AbortController()
    let said = 0
    let late: NodeJS.Timeout | undefined
    let text = ''
    const tellText = (): void => {
      clearTimeout(late)
      late = undefined
      said = Date.now()
      if (work) emit({ type: 'text', id: work.id, text })
    }
    const watch: Watcher = {
      changed(invention) {
        work = { id: invention.id, controller, invention }
        emit({ type: 'invention', invention })
      },
      text(next) {
        text = next
        if (Date.now() - said >= TEXT_EVERY_MS) tellText()
        else late ??= setTimeout(tellText, TEXT_EVERY_MS)
      }
    }
    const done = start(watch, controller.signal)
    const id = (work as { id: string } | null)?.id
    if (!id) throw new Error('An invention has to say that it started')
    void done
      .then(({ invention, bundle }) => store.keepInvention(invention, bundle))
      .catch((error: unknown) => console.error('[jay] A new skill could not be kept', error))
      .finally(() => {
        clearTimeout(late)
        work = null
        tell()
      })
    return id
  }

  const again = (request: string, skill: string | null, { card, source, tests, by }: { card: SkillCard; source: string; tests: string; by: string }, lock: LockedPackage[]): string =>
    begin((watch, signal) => inventor.check({ request, skill, draft: { card, source, tests, by }, lock }, watch, signal))

  async function runNow({ what, inputs }: RunRequest, signal?: AbortSignal): Promise<SkillRun> {
    const skill = 'skill' in what ? skillOf(what.skill) : null
    const draft = 'invention' in what ? inventionOf(what.invention) : null
    if (skill && !(skill.on && currentOf(skill).approved)) throw new SkillError('This skill is switched off. You can switch it on under Skills.')
    if (draft && (draft.state !== 'ready' || !draft.draft)) throw new SkillError('This draft isn’t ready to be tried.')
    const card = skill ? currentOf(skill).card : draft?.draft?.card
    if (!card) throw new SkillError('This skill isn’t there any more.')
    const values: Record<string, InputValue> = {}
    const given: Record<string, { name: string; bytes: Uint8Array }> = {}
    for (const [name, value] of Object.entries(readInputs(card, inputs))) {
      if (card.inputs.find((input) => input.name === name)?.type !== 'file') values[name] = value
      else {
        const file = files.get(String(value))
        if (!file) throw new SkillError('Pick the file again. JAY only keeps it until it closes.')
        given[name] = file
      }
    }
    if (draft && card.sites.length > 0 && !trusted.has(draft.id)) {
      const yes = await approve({ title: `Let “${card.title}” go online to try it?`, detail: `This draft isn’t installed yet. It may:\n${bullets(permissionsOf(card))}`, yes: 'Let it' })
      if (!yes) throw new SkillError('JAY didn’t run it, because it needs its website.')
      trusted.add(draft.id)
    }
    if (runs.size >= MOST_RUNS) throw new SkillError('Too many skills are running. Wait a moment.')
    const controller = new AbortController()
    const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    runs.add(controller)
    try {
      const code = skill ? await store.bundle(skill.id, skill.current) : await store.draftBundle(draft?.id ?? '')
      const { web, contacted } = createSkillWeb({ sites: card.sites, localOnly, send, signal: stop })
      const result = await sandbox({ mode: 'run', code, input: values, files: given, saved: skill && card.keeps ? await store.saved(skill.id) : null, seconds: RUN_SECONDS }, web, stop)
      if (stop.aborted) throw new SkillError('Stopped.')
      if (!result.ok) {
        if (skill) onFault?.({ id: skill.id, title: card.title }, result.error)
        throw new SkillError(result.error)
      }
      if (!('text' in result)) throw new SkillError('It ended without a result.')
      const made = result.files.map(checkFile)
      if (skill) {
        if (card.keeps && result.saved) await store.save(skill.id, result.saved.value)
        const latest = store.skills().find(({ id }) => id === skill.id)
        if (latest) await store.put({ ...latest, uses: latest.uses + 1, lastUsed: now() })
        tell()
      }
      return { skill: skill?.id ?? null, title: card.title, text: result.text, files: made.map((file) => ({ ref: keep(file), name: file.name, bytes: file.bytes.length, picture: file.picture })), sites: contacted(), log: result.log }
    } finally {
      runs.delete(controller)
    }
  }

  return {
    state,
    invent(request) {
      if (!request.skill && store.skills().length >= SKILL_LIMITS.skills) throw new SkillError(`JAY keeps at most ${SKILL_LIMITS.skills} skills. Remove one first.`)
      if (localOnly() && isCloudModel(request.model)) throw new SkillError('Local-only mode is on, so choose a model on this computer.')
      const before = request.skill ? currentOf(skillOf(request.skill)) : null
      return begin((watch, signal) => inventor.invent({ request: { ...request, packages: request.packages && !localOnly() }, before, skills: store.skills() }, watch, signal))
    },
    edit({ from, source, tests, packages, sites }) {
      const [request, skill, base, lock] = ((): [string, string | null, SkillCard, LockedPackage[]] => {
        if ('skill' in from) {
          const version = currentOf(skillOf(from.skill))
          return ['Changed by hand', from.skill, version.card, version.lock]
        }
        const invention = inventionOf(from.invention)
        if (!invention.draft) throw new SkillError('There is no code to change yet.')
        return [invention.request, invention.skill, invention.draft.card, invention.draft.lock]
      })()
      return again(request, skill, { card: readCard({ ...base, packages, sites }), source, tests, by: 'You' }, lock)
    },
    update(id) {
      const { card, source, tests } = currentOf(skillOf(id))
      if (card.packages.length === 0) throw new SkillError('This skill has no packages.')
      return again('Newer packages', id, { card, source, tests, by: 'You' }, [])
    },
    stop: () => work?.controller.abort(),
    async discard(id) {
      if (work?.id === id) throw new SkillError('Stop it first.')
      await store.dropInvention(id)
      tell()
    },
    async install(id) {
      const { state: ready, draft, skill: target, request } = inventionOf(id)
      if (ready !== 'ready' || !draft) throw new SkillError('Only a draft that passed its tests can be installed.')
      const before = target ? skillOf(target) : null
      const taken = store.skills().filter((entry) => entry.id !== target).map((entry) => currentOf(entry).card.command)
      const card = { ...draft.card, command: freeCommand(draft.card.command, taken) }
      if (taken.includes(card.command)) throw new SkillError(`Another skill has the command /${card.command} already.`)
      const code = await store.draftBundle(id)
      if (!(await approve(questionFor(card, draft.lock, before ? currentOf(before).card : null, draft.results.length)))) return null
      // The dialog can stay open for long, so both have to be there still.
      inventionOf(id)
      const now_ = target ? skillOf(target) : null
      const n = Math.max(0, ...(now_?.versions.map((version) => version.n) ?? [])) + 1
      const version: SkillVersion = { n, at: now(), note: request, by: draft.by, card, source: draft.source, tests: draft.tests, lock: draft.lock, results: draft.results, approved: true }
      const skill: Skill = now_
        ? { ...now_, versions: [version, ...now_.versions].slice(0, SKILL_LIMITS.versions), current: n, on: true }
        : { id: randomUUID(), versions: [version], current: n, on: true, uses: 0, lastUsed: null }
      await store.put(skill, [{ n, code }])
      await store.dropInvention(id)
      note('skill-installed')
      tell()
      return skill.id
    },
    async change(change) {
      const skill = skillOf(change.id)
      if (change.type === 'remove') {
        await store.remove(skill.id)
        note('skill-removed')
      } else if (change.type === 'version') {
        const version = versionOf(skill, change.n)
        if (!version) throw new SkillError('This version isn’t there any more.')
        if (!(await mayRun(version))) return false
        await store.put({ ...approvedIn(skillOf(skill.id), change.n), current: change.n })
      } else if (change.on) {
        const version = currentOf(skill)
        if (!(await mayRun(version))) return false
        await store.put({ ...approvedIn(skillOf(skill.id), version.n), on: true })
      } else await store.put({ ...skill, on: false })
      tell()
      return true
    },
    updates: (id) => npm.updates(currentOf(skillOf(id)).lock, new AbortController().signal),
    async run(request, signal) {
      const id = 'skill' in request.what ? request.what.skill : null
      const keeps = id ? currentOf(skillOf(id)).card.keeps : false
      if (!id || !keeps) return runNow(request, signal)
      const next = (queues.get(id) ?? Promise.resolve()).then(() => runNow(request, signal))
      queues.set(id, next.catch(() => undefined))
      return next
    },
    async pick() {
      const file = await system.pickFile()
      if (!file) return null
      if (file.bytes.length > SKILL_LIMITS.fileBytes) throw new SkillError(`A skill takes files up to ${SKILL_LIMITS.fileBytes / 1024 / 1024} MB.`)
      const name = basename(file.path)
      return { ref: keep({ name, bytes: file.bytes, picture: null }), name, bytes: file.bytes.length }
    },
    async save(ref) {
      const file = files.get(ref)
      if (!file) throw new SkillError('This file is gone, because JAY keeps results only for a while. Run the skill again.')
      return system.saveFile(file.name, file.bytes)
    },
    usable: () => usableOf(store.skills()),
    cancelAll() {
      work?.controller.abort()
      runs.forEach((controller) => controller.abort())
      files.clear()
    }
  }
}

