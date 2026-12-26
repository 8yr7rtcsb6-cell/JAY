import { stat, readFile } from 'node:fs/promises'
import { basename, relative } from 'node:path'
import {
  isApprovedSite, MAX_DOCUMENTS, PERMISSION_OF, PERMISSIONS, SHARE_MINUTES, siteOf, websiteFrom, type Activity, type ComputerChange, type ComputerState, type DocumentInfo,
  type FileAction, type FoundFile, type InstalledApp, type PermissionId, type Reminder, type ScreenPicture, type ScreenSource, type Step, type StepView, type Task
} from '@shared/computer'
import { LOCAL_ONLY } from '@shared/endpoint'
import { isReadable, localTime } from '@shared/computerWords'
import { Refusal } from '@shared/fields'
import type { ActivityLog, Undo } from './activity'
import { appNamed, type Apps, type FoundApp } from './apps'
import type { ReadDocument } from './documents/client'
import type { Extracted } from './documents/extract'
import { choosePassages } from './documents/passages'
import { ComputerError, inWords } from './error'
import { cleanName, whyNotFolder, whyNotOpen, type Place, type Places } from './places'
import type { Reminders } from './reminders'
import type { Screen } from './screen'
import type { RuleStore, SavedApp } from './store'

/** An offer nobody answered is worth nothing later: the files may have changed, and so may the mind. */
const OFFER_MS = 10 * 60_000
const LARGEST_DOCUMENT = 60 * 1024 * 1024
const KEPT_DOCUMENTS = 12

interface Effect {
  found?: FoundFile[]
  undo?: Undo
  /** Replaces the usual "done" sentence. */
  say?: string
}
/** A step whose target JAY looked up itself. */
interface Ready {
  view: Omit<StepView, 'state'>
  permission: PermissionId
  ask: boolean
  /** Full paths, for the system's own dialog. Set for what changes the user's files. */
  confirm?: string
  /** What to say afterwards. */
  after: string
  run: () => Promise<Effect | void>
}

interface Dependencies {
  rules: RuleStore
  places: Places
  apps: Apps
  log: ActivityLog
  reminders: Reminders
  screen: Screen
  read: ReadDocument
  system: {
    openPath: (path: string) => Promise<string>
    showInFolder: (path: string) => void
    openWebsite: (address: string) => Promise<void>
    /** The system's own dialogs. Nothing in JAY's window can press their buttons. */
    pickFolder: () => Promise<string | null>
    pickDocuments: () => Promise<string[]>
    approve: (question: { title: string; detail: string; yes: string }) => Promise<boolean>
  }
  /** Local-only mode: no websites, because an address or a search tells somebody something. */
  localOnly: () => boolean
  /** Where JAY keeps its own data. */
  own: string
  emit: (state: ComputerState) => void
  now: () => number
}

export interface DocumentText {
  name: string
  text: string
  note: string | null
}

export interface ComputerDesk {
  state: () => ComputerState
  installed: () => Promise<InstalledApp[]>
  change: (change: ComputerChange) => Promise<void>
  addFolder: (change: boolean) => Promise<boolean>
  /** Null when the words turn out to mean something else, so a model should get them. */
  propose: (id: string, steps: Step[], by: string, sure: boolean) => Promise<Task | null>
  /** Only a click in the window ends up here. */
  decide: (id: string, yes: boolean) => Promise<Task>
  /** The user pressed a button beside a file that JAY found. */
  act: (ref: string, action: FileAction) => Promise<void>
  pickDocuments: () => Promise<DocumentInfo[]>
  /** The text of a document for one model. Writes down who got it before it hands it over. */
  textOf: (ref: string, reader: { model: string; company: string | null }, question: string, room: number) => Promise<DocumentText>
  activity: () => Activity[]
  clearActivity: () => Promise<void>
  undo: (id: string) => Promise<void>
  screens: () => Promise<ScreenSource[]>
  look: (id: string) => Promise<ScreenPicture>
  share: (id: string | null) => Promise<void>
  /** A fresh picture of what is being shared. Null when nothing is. */
  glance: () => Promise<ScreenPicture | null>
  /** Names a local model needs to know, to turn "my browser" into one of them. */
  known: () => { apps: string[]; folders: string[] }
  checkReminders: () => Promise<Reminder[]>
  /** Drops open offers and ends sharing, when the window goes. */
  forget: () => void
}

const day = (at: number, now: number): string => {
  const [date, today] = [new Date(at), new Date(now)]
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return `on ${date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })}`
}
const REPEATED = { never: '', daily: ', then every day', weekdays: ', then every weekday', weekly: ', then every week' } as const

export function createComputerDesk({ rules, places, apps, log, reminders, screen, read, system, localOnly, own, emit, now }: Dependencies): ComputerDesk {
  const offers = new Map<string, { steps: Ready[]; views: StepView[]; by: string; until: number; read: string | null }>()
  const documents = new Map<string, { changed: number; value: Extracted }>()
  let sharing: { id: string; name: string; until: number } | null = null

  const sharingNow = (): typeof sharing => {
    if (sharing && sharing.until <= now()) sharing = null
    return sharing
  }
  const state = (): ComputerState => {
    const { paused, permissions, apps: approved, folders, sites } = rules.get()
    const shared = sharingNow()
    return {
      paused, permissions, sites,
      apps: approved.map(({ id, name }) => ({ id, name })),
      folders: folders.map(({ id, path, change }) => ({ id, name: basename(path) || path, path, change, missing: missing.has(id) })),
      reminders: reminders.list(),
      sharing: shared ? { name: shared.name, until: shared.until } : null
    }
  }
  const missing = new Set<string>()
  const tell = async (): Promise<void> => {
    missing.clear()
    await Promise.all(rules.get().folders.map(({ id, path }) => stat(path).catch(() => missing.add(id))))
    emit(state())
  }

  /** Checked when something is offered, and again right before it happens. */
  const mustBeAllowed = (permission: PermissionId): void => {
    const { paused, permissions } = rules.get()
    if (paused) throw new ComputerError('You paused JAY’s access to this computer. You can end that under Computer.')
    if (permissions[permission] === 'off') throw new ComputerError(`“${PERMISSIONS[permission].label}” is turned off. You can change that under Computer.`)
  }
  const level = (permission: PermissionId): string => rules.get().permissions[permission]

  /** Nothing happens without an entry that says it is about to. */
  const logged = async <T extends Effect | void>(permission: PermissionId, text: string, by: string, run: () => Promise<T>): Promise<T> => {
    const entry = await log.begin(permission, text, by)
    try {
      const effect = await run()
      await log.end(entry, 'done', effect?.undo ? { undo: effect.undo } : {}).catch((error: unknown) => console.warn('[jay] could not finish the activity entry', error))
      return effect
    } catch (error) {
      await log.end(entry, 'failed', { note: inWords(error) ?? 'A fault in JAY' }).catch(() => undefined)
      throw error
    }
  }

  const shortPath = (place: Place): string => {
    const way = relative(place.root.path, place.path)
    return [basename(place.root.path), ...(way ? way.split(/[\\/]/) : [])].join(' › ')
  }

  /** The one file somebody means. With several, the user has to pick, never JAY. */
  const oneFile = async (name: string, options?: { readable: boolean }): Promise<FoundFile> => {
    const files = await places.named(name, options)
    const [first, second] = files
    if (!first) throw new ComputerError(`I can’t find “${name}” in the folders you approved.`)
    if (second) throw new Several(files, name)
    return first
  }
  class Several extends ComputerError {
    constructor(readonly files: FoundFile[], name: string) {
      super(`I found ${files.length} files that could be “${name}”. Which one do you mean?`)
    }
  }

  async function openApp(name: string, sure: boolean): Promise<Ready | null> {
    const known: SavedApp[] = rules.get().apps
    const approved = appNamed(known, name)
    const found: FoundApp[] = approved.length > 0 ? [] : appNamed(await apps.installed(), name)
    const matches = approved.length > 0 ? approved : found
    const [app, second] = matches
    if (second) throw new ComputerError(`Several applications fit “${name}”: ${matches.slice(0, 6).map((entry) => entry.name).join(', ')}. Say the full name.`)
    if (!app) {
      const folder = rules.get().folders.find(({ path }) => basename(path).toLowerCase() === name.toLowerCase())
      if (folder) {
        mustBeAllowed('open')
        const label = `the folder “${basename(folder.path)}”`
        return { view: { do: 'open_app', line: `Open ${label}` }, permission: 'open', ask: true, after: `Opened ${label}.`, run: () => opened(folder.path) }
      }
      if (!sure) return null
      throw new ComputerError(`I can’t find an application called “${name}” that I may open. Computer shows which ones there are.`)
    }
    const isNew = found.length > 0
    return {
      view: { do: 'open_app', line: `Open ${app.name}`, ...(isNew ? { detail: 'You haven’t approved this application yet. Saying yes approves it, and you can take that back under Computer.' } : {}) },
      permission: 'apps',
      ask: isNew || level('apps') === 'ask',
      after: `Opened ${app.name}.`,
      run: async () => {
        if (isNew) await rules.update({ apps: [...rules.get().apps.filter(({ id }) => id !== app.id), app] })
        else if (!rules.get().apps.some(({ id }) => id === app.id)) throw new ComputerError(`${app.name} isn’t approved any more.`)
        await apps.launch(app)
      }
    }
  }
  const opened = async (path: string): Promise<void> => {
    const problem = await system.openPath(path)
    if (problem) throw new ComputerError('This computer has no application for that.')
  }

  /** Looks up what a step really means. `made` are folders that earlier steps of the same request will create. */
  async function prepare(step: Step, sure: boolean, made: Map<string, Place>): Promise<Ready | null> {
    const permission = PERMISSION_OF[step.do]
    if (step.do !== 'open_app' || sure) mustBeAllowed(permission)
    const ask = level(permission) !== 'allow'
    const toFolder = async (words: string | undefined): Promise<Place> => made.get((words ?? '').toLowerCase()) ?? places.folder(words)

    switch (step.do) {
      case 'open_app': {
        const ready = await openApp(step.app, sure)
        if (ready) mustBeAllowed(ready.permission)
        return ready
      }
      case 'find_files': {
        const what = step.kind === 'any' ? 'files' : `${step.kind === 'pdf' ? 'PDF' : step.kind === 'model' ? '3D' : step.kind} files`
        const about = step.words ? ` with “${step.words}”` : ''
        return {
          view: { do: step.do, line: `Find ${what}${about}` }, permission, ask: false, after: '',
          run: async () => {
            const { files, more, cut } = await places.find(step.words ?? '', step.kind)
            const count = files.length === 0 ? `I found no ${what}${about} in the folders you approved.` : more ? `Here are the ${files.length} that fit best.` : files.length === 1 ? 'I found one.' : `I found ${files.length}.`
            return { found: files, say: `${count}${cut ? ' There’s so much in there that I stopped looking after a while. A smaller folder helps.' : ''}` }
          }
        }
      }
      case 'open_file':
      case 'show_file': {
        const file = await oneFile(step.file)
        const isOpen = step.do === 'open_file'
        const problem = isOpen ? whyNotOpen(file.name) : null
        if (problem) throw new ComputerError(problem)
        return {
          view: { do: step.do, line: isOpen ? `Open ${file.name}` : `Show ${file.name} in its folder`, detail: `In ${file.place}` },
          permission, ask: isOpen, after: isOpen ? `Opened ${file.name}.` : `There it is: ${file.name}.`,
          run: () => (isOpen ? openFile(file.ref) : showFile(file.ref))
        }
      }
      case 'read_file':
        throw new Error('Reading is handled by `propose`')
      case 'open_website':
      case 'search_web': {
        if (localOnly()) throw new ComputerError(LOCAL_ONLY)
        const url = step.do === 'open_website' ? websiteFrom(step.address) : new URL(`https://duckduckgo.com/?q=${encodeURIComponent(step.words)}`)
        const isKnown = isApprovedSite(url, rules.get().sites)
        const line = step.do === 'open_website' ? `Open ${siteOf(url)} in your browser` : `Search the web for “${step.words}” in your browser`
        return {
          view: { do: step.do, line, detail: step.do === 'open_website' ? url.href : 'DuckDuckGo gets these words.' },
          permission, ask: ask || !isKnown, after: step.do === 'open_website' ? `Opened ${siteOf(url)} in your browser.` : 'The results are in your browser.',
          run: () => system.openWebsite(url.href)
        }
      }
      case 'create_folder': {
        const inside = await toFolder(step.inside)
        const name = cleanName(step.name)
        const parts = (step.parts ?? []).map(cleanName)
        const path = `${inside.path}/${name}`
        made.set(name.toLowerCase(), { path, root: inside.root })
        if (!inside.root.change) throw new ComputerError(`JAY may only look in “${basename(inside.root.path)}”. You can allow changes there under Computer.`)
        return {
          view: { do: step.do, line: `Create the folder “${name}” in ${shortPath(inside)}`, ...(parts.length > 0 ? { detail: `With ${parts.join(', ')} in it` } : {}) },
          permission, ask, after: `Created “${name}” in ${shortPath(inside)}${parts.length > 0 ? `, with ${parts.join(', ')}` : ''}.`,
          run: async () => ({ undo: { do: 'remove-folders', paths: await places.create(inside, name, parts) } })
        }
      }
      case 'rename_file': {
        const { ref, name, place } = await oneFile(step.file)
        const to = cleanName(step.name)
        const { path } = await places.locate(ref)
        return {
          view: { do: step.do, line: `Rename ${name} to ${to}`, detail: `In ${place}` },
          permission, ask: true, confirm: `Rename\n${path}\nto\n${to}`, after: `Renamed ${name} to ${to}.`,
          run: async () => {
            const now_ = await places.locate(ref)
            return { undo: { do: 'move', from: now_.path, to: await places.rename(now_, to) } }
          }
        }
      }
      case 'move_file': {
        const { ref, name, place } = await oneFile(step.file)
        const target = await toFolder(step.to)
        const { path } = await places.locate(ref)
        return {
          view: { do: step.do, line: `Move ${name} to ${shortPath(target)}`, detail: `From ${place}` },
          permission, ask: true, confirm: `Move\n${path}\ninto\n${target.path}`, after: `Moved ${name} to ${shortPath(target)}.`,
          run: async () => {
            const now_ = await places.locate(ref)
            return { undo: { do: 'move', from: now_.path, to: await places.move(now_, target) } }
          }
        }
      }
      case 'set_reminder': {
        const at = step.minutes ? now() + step.minutes * 60_000 : timeFrom(step.at)
        if (at <= now()) throw new ComputerError('That time has passed already. Say when, for example “tomorrow at 9”.')
        const repeat = step.repeat ?? 'never'
        const when = `${day(at, now())} at ${localTime(new Date(at)).slice(11)}${REPEATED[repeat]}`
        return {
          view: { do: step.do, line: `Remind you ${when}`, detail: step.text }, permission, ask,
          after: `I’ll remind you ${when}: ${step.text}`,
          run: async () => void (await reminders.add(step.text, at, repeat))
        }
      }
    }
  }
  const timeFrom = (at: string | undefined): number => {
    const time = at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? new Date(at).getTime() : NaN
    if (Number.isNaN(time)) throw new ComputerError('When shall I remind you? Say for example “in 20 minutes” or “tomorrow at 9”.')
    return time
  }

  const openFile = async (ref: string): Promise<void> => {
    const { path } = await places.locate(ref)
    const problem = whyNotOpen(basename(path))
    if (problem) throw new ComputerError(problem)
    await opened(path)
  }
  const showFile = async (ref: string): Promise<void> => system.showInFolder((await places.locate(ref)).path)

  /** Says what went wrong in the chat instead of throwing. Faults in JAY still show up as such. */
  const failed = (id: string, error: unknown, views: StepView[] = [], before = ''): Task => {
    const words = inWords(error) ?? (error instanceof Refusal ? `${error.message}.` : null)
    if (words === null) throw error
    const text = before ? `${before} Then I stopped. ${words}` : words
    return { id, state: 'failed', steps: views, found: error instanceof Several ? error.files : [], read: null, text }
  }

  /** One after the other. The first that fails ends it, so nothing builds on something that isn't there. */
  async function carryOut(id: string, steps: Ready[], by: string): Promise<Task> {
    const views: StepView[] = steps.map(({ view }) => ({ ...view, state: 'waiting' }))
    const said: string[] = []
    const found: FoundFile[] = []
    for (const [index, step] of steps.entries()) {
      const view = views[index]
      try {
        mustBeAllowed(step.permission)
        const effect = await logged(step.permission, step.view.detail && step.view.do !== 'open_app' ? `${step.view.line}. ${step.view.detail}` : step.view.line, by, step.run)
        if (view) view.state = 'done'
        found.push(...(effect?.found ?? []))
        said.push(effect?.say ?? step.after)
      } catch (error) {
        if (view) view.state = 'failed'
        return failed(id, error, views, said.join(' '))
      } finally {
        await tell()
      }
    }
    return { id, state: 'done', steps: views, found, read: null, text: said.join(' ') }
  }

  async function proposeReading(id: string, name: string, by: string, sure: boolean): Promise<Task | null> {
    if (rules.get().folders.length === 0 && !sure) return null
    mustBeAllowed('read')
    const file = await oneFile(name, { readable: true })
    const ask = level('read') === 'ask'
    const line = `Read ${file.name}`
    offers.set(id, { steps: [], views: [], by, until: now() + OFFER_MS, read: line })
    return {
      id, state: 'open', steps: [{ do: 'read_file', line, detail: `In ${file.place}`, state: 'waiting' }], found: [],
      read: { ref: file.ref, name: file.name, ask }, text: ask ? `May I read ${file.name}?` : `Reading ${file.name}.`
    }
  }

  return {
    state,
    async installed() {
      const approved = rules.get().apps
      const found = await apps.installed()
      return found.map(({ id, name }) => ({ id, name, approved: approved.some((entry) => entry.id === id) }))
    },
    async change(change) {
      const { apps: approved, folders, sites, permissions } = rules.get()
      const noted = (text: string): Promise<void> => log.note(null, text, 'You', 'done')
      switch (change.type) {
        case 'pause':
          await noted(change.paused ? 'Paused JAY’s access to this computer' : 'Ended the pause')
          await rules.update({ paused: change.paused })
          if (change.paused) {
            offers.clear()
            sharing = null
          }
          break
        case 'permission': {
          const words = { off: 'off', ask: 'ask first', allow: 'without asking' }[change.level]
          await noted(`Set “${PERMISSIONS[change.id].label}” to ${words}`)
          await rules.update({ permissions: { ...permissions, [change.id]: change.level } })
          if (change.id === 'screen' && change.level === 'off') sharing = null
          break
        }
        case 'approve-app': {
          const app = (await apps.installed()).find(({ id }) => id === change.id)
          if (!app) throw new ComputerError('That application isn’t installed any more.')
          await noted(`Approved ${app.name}`)
          await rules.update({ apps: [...approved.filter(({ id }) => id !== app.id), app].sort((a, b) => a.name.localeCompare(b.name)) })
          break
        }
        case 'remove-app':
          await noted(`Took back the approval of ${approved.find(({ id }) => id === change.id)?.name ?? 'an application'}`)
          await rules.update({ apps: approved.filter(({ id }) => id !== change.id) })
          break
        case 'folder':
          await noted(`JAY may ${change.change ? 'make changes' : 'only look'} in ${basename(folders.find(({ id }) => id === change.id)?.path ?? 'a folder')}`)
          await rules.update({ folders: folders.map((folder) => (folder.id === change.id ? { ...folder, change: change.change } : folder)) })
          break
        case 'remove-folder':
          await noted(`Took back the approval of ${basename(folders.find(({ id }) => id === change.id)?.path ?? 'a folder')}`)
          await rules.update({ folders: folders.filter(({ id }) => id !== change.id) })
          break
        case 'add-site':
          await noted(`Added ${change.site} to the approved websites`)
          await rules.update({ sites: [...new Set([...sites, change.site])].sort() })
          break
        case 'remove-site':
          await noted(`Removed ${change.site} from the approved websites`)
          await rules.update({ sites: sites.filter((site) => site !== change.site) })
          break
        case 'remove-reminder':
          await reminders.remove(change.id)
          break
        case 'finish-reminder':
          await reminders.finish(change.id)
          break
        case 'snooze-reminder':
          await reminders.snooze(change.id)
          break
      }
      await tell()
    },
    async addFolder(change) {
      const path = await system.pickFolder()
      if (!path) return false
      const problem = await whyNotFolder(path, own)
      if (problem) throw new ComputerError(problem)
      const { folders } = rules.get()
      if (folders.some((folder) => folder.path === path)) throw new ComputerError('That folder is on the list already.')
      await log.note(null, `Approved the folder ${basename(path)}, ${change ? 'also for changes' : 'only to look'}`, 'You', 'done')
      await rules.update({ folders: [...folders, { id: crypto.randomUUID(), path, change }] })
      await tell()
      return true
    },

    async propose(id, steps, by, sure) {
      const ready: Ready[] = []
      try {
        const [only] = steps
        if (only?.do === 'read_file') return await proposeReading(id, only.file, by, sure)
        const made = new Map<string, Place>()
        for (const step of steps) {
          const next = await prepare(step, sure, made)
          if (!next) return null
          ready.push(next)
        }
      } catch (error) {
        // "Read the last chapter" can be about something else entirely.
        if (!sure && error instanceof ComputerError && !(error instanceof Several) && steps[0]?.do === 'read_file' && !/\.[a-z0-9]+$/i.test(steps[0].file)) return null
        const task = failed(id, error)
        const blocked = steps.find((step) => rules.get().paused || level(PERMISSION_OF[step.do]) === 'off')
        if (blocked) await log.note(PERMISSION_OF[blocked.do], `Asked to: ${PERMISSIONS[PERMISSION_OF[blocked.do]].label.toLowerCase()}`, by, 'blocked', task.text)
        return task
      }
      if (!ready.some(({ ask }) => ask)) return carryOut(id, ready, by)
      const views = ready.map(({ view }): StepView => ({ ...view, state: 'waiting' }))
      offers.set(id, { steps: ready, views, by, until: now() + OFFER_MS, read: null })
      const [first] = views
      const text = views.length === 1 && first ? `Shall I ${first.line.charAt(0).toLowerCase()}${first.line.slice(1)}?` : `Shall I do these ${views.length} things?`
      return { id, state: 'open', steps: views, found: [], read: null, text }
    },
    async decide(id, yes) {
      const offer = offers.get(id)
      // Taken out first, so two quick clicks can't do it twice.
      offers.delete(id)
      if (!offer || offer.until < now()) return { id, state: 'failed', steps: [], found: [], read: null, text: 'That offer has ended, so I did nothing. Ask me again.' }
      const { steps, views, by } = offer
      const decline = async (text: string): Promise<Task> => {
        if (offer.read) await log.note('read', offer.read, by, 'declined')
        for (const { permission, view } of steps) await log.note(permission, view.line, by, 'declined')
        return { id, state: 'declined', steps: views, found: [], read: null, text }
      }
      if (!yes) return decline('All right, I left it.')
      const changes = steps.flatMap(({ confirm }) => confirm ?? [])
      if (changes.length > 0) {
        const sure = await system.approve({ title: changes.length === 1 ? 'Let JAY change this file?' : `Let JAY change ${changes.length} files?`, detail: `${changes.join('\n\n')}\n\nJAY never replaces a file. You can undo this under Computer.`, yes: 'Go ahead' })
        if (!sure) return decline('I changed nothing.')
      }
      return carryOut(id, steps, by)
    },
    async act(ref, action) {
      const permission: PermissionId = action === 'open' ? 'open' : 'find'
      mustBeAllowed(permission)
      const { path } = await places.locate(ref)
      await logged(permission, `${action === 'open' ? 'Open' : 'Show'} ${basename(path)}`, 'You', () => (action === 'open' ? openFile(ref) : showFile(ref)))
    },
    async pickDocuments() {
      const paths = await system.pickDocuments()
      const files = await Promise.all(paths.slice(0, MAX_DOCUMENTS).map((path) => places.remember(path)))
      const other = files.find(({ name }) => !isReadable(name))
      if (other) throw new ComputerError(`JAY can’t read ${other.name}. It reads PDF, Word, Excel, PowerPoint, OpenDocument and text files.`)
      return files.map(({ ref, name }) => ({ ref, name }))
    },
    async textOf(ref, { model, company }, question, room) {
      const place = await places.locate(ref)
      // What the user picked in the system's dialog needs no other permission. The rest does.
      if (!place.picked) mustBeAllowed('read')
      const name = basename(place.path)
      let passages = { text: '', note: null as string | null }
      await logged('read', company ? `Send ${name} to ${company}, for ${model}` : `Read ${name} with ${model} on this computer`, 'You', async () => {
        const { size, mtimeMs: changed } = await stat(place.path)
        if (size > LARGEST_DOCUMENT) throw new ComputerError(`${name} is larger than 60 MB, which is more than I can read.`)
        let known = documents.get(ref)
        if (known?.changed !== changed) {
          known = { changed, value: await read(name, await readFile(place.path)) }
          documents.delete(ref)
          documents.set(ref, known)
          const [oldest] = documents.keys()
          if (documents.size > KEPT_DOCUMENTS && oldest) documents.delete(oldest)
        }
        passages = choosePassages(known.value, question, room)
      })
      return { name, ...passages }
    },

    activity: log.list,
    clearActivity: log.clear,
    async undo(id) {
      const undo = log.undoOf(id)
      if (!undo) throw new ComputerError('This can’t be undone any more.')
      mustBeAllowed(undo.do === 'move' ? 'organise' : 'folders')
      const text = undo.do === 'move' ? `Put ${basename(undo.to)} back` : `Remove the empty folder ${basename(undo.paths[0] ?? '')}`
      await logged(undo.do === 'move' ? 'organise' : 'folders', text, 'You', () => (undo.do === 'move' ? places.putBack(undo.to, undo.from) : places.removeEmpty(undo.paths)))
      await log.undone(id)
    },

    async screens() {
      mustBeAllowed('screen')
      return screen.sources()
    },
    async look(id) {
      mustBeAllowed('screen')
      const picture = await screen.look(id)
      await log.note('screen', `Took a picture of “${picture.name}”`, 'You', 'done')
      return picture
    },
    async share(id) {
      if (id === null) {
        if (sharing) await log.note('screen', `Stopped looking at “${sharing.name}”`, 'You', 'done')
        sharing = null
      } else {
        mustBeAllowed('screen')
        const source = (await screen.sources()).find((entry) => entry.id === id)
        if (!source) throw new ComputerError('That window is closed or hidden now. Pick another one.')
        await log.note('screen', `Started to look at “${source.name}” with every message, for ${SHARE_MINUTES} minutes at most`, 'You', 'done')
        sharing = { id, name: source.name, until: now() + SHARE_MINUTES * 60_000 }
      }
      await tell()
    },
    async glance() {
      const shared = sharingNow()
      if (!shared) return null
      mustBeAllowed('screen')
      try {
        const picture = await screen.look(shared.id)
        await log.note('screen', `Took a picture of “${picture.name}”`, 'You, by sharing it', 'done')
        return picture
      } catch (error) {
        sharing = null
        await tell()
        throw error
      }
    },
    known: () => ({ apps: rules.get().apps.map(({ name }) => name), folders: rules.get().folders.map(({ path }) => basename(path)) }),
    async checkReminders() {
      const due = await reminders.check()
      if (due.length > 0) await tell()
      return due
    },
    forget() {
      offers.clear()
      sharing = null
    }
  }
}
