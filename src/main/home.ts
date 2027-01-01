import { app, clipboard, dialog, globalShortcut, nativeImage, Notification, powerMonitor, powerSaveBlocker, shell, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import type { ComputerEvent } from '@shared/computer'
import { READABLE } from '@shared/computerWords'
import { IPC } from '@shared/ipc'
import { THEMES } from '@shared/look'
import type { EventType } from '@shared/security'
import { SKILL_LIMITS } from '@shared/skills'
import { keysOf, toAccelerator } from '@shared/shortcuts'
import { createAssetStore } from './assets/store'
import { createAssistant } from './assistant/assistant'
import { createModelDownloads } from './assistant/downloads'
import { buildSystemPrompt } from './assistant/persona'
import { createOllamaProvider } from './assistant/providers/ollama'
import { createRouter } from './assistant/providers/router'
import { createSkills } from './assistant/skills'
import { createAdapters } from './cloud/adapters'
import { createBrowserFetch } from './cloud/browserFetch'
import { createCloud } from './cloud/cloud'
import { createCloudConfig } from './cloud/config'
import { createRequestLog } from './cloud/requests'
import { createUsageStore } from './cloud/usage'
import { createVault, type Cipher } from './cloud/vault'
import { createActivityLog } from './computer/activity'
import { createApps } from './computer/apps'
import { createComputerDesk } from './computer/desk'
import { createReadDocument } from './computer/documents/client'
import { helper } from './services/resources'
import documentReader from './computer/documents/reader?modulePath'
import { createPlaces } from './computer/places'
import { createReminders } from './computer/reminders'
import { createScreen } from './computer/screen'
import { createRuleStore } from './computer/store'
import { createCouncil } from './council/council'
import { createRunner } from './engineering/runner'
import { createStepStore } from './engineering/steps'
import { createToolbox } from './engineering/toolbox'
import { createWorkshop } from './engineering/workshop'
import { createCompute } from './forge/compute'
import { createForge } from './forge/forge'
import { http } from './forge/http'
import { createPresets } from './forge/presets'
import { createPresetPlaces, createSlice, createSlicerCheck } from './forge/slicer'
import { createForgeStore } from './forge/store'
import createForgeWorker from './forge/worker?nodeWorker'
import { createCadEngine } from './cad/client'
import createCadWorker from './cad/worker?nodeWorker'
import { createMediaEngine } from './media/engine'
import { createMediaFiles } from './media/files'
import { packsFor, unsupportedHere } from './media/packs'
import { createMediaStore } from './media/store'
import { createMediaStudio } from './media/studio'
import { createDesk } from './memory/desk'
import { createBundler } from './skills/bundle'
import { createSandbox, SANDBOX_ARGS } from './skills/client'
import { createSkillsDesk } from './skills/desk'
import { SkillError } from './skills/error'
import { createInventor } from './skills/inventor'
import { createNpm } from './skills/npm'
import { createSkillStore } from './skills/store'
import { createSend } from './skills/web'
import skillWorker from './skills/worker?modulePath'
import { createPortable } from './memory/portable'
import { createLibraryStore } from './memory/store'
import { createAccount } from './account/account'
import { createAdmin } from './account/admin'
import { createChoiceStore } from './plan/choice'
import { createPlan, PlanError, previewOf } from './plan/plan'
import { unpacked } from './services/resources'
import { createSettingsStore } from './services/settings'
import { createTelemetry } from './services/telemetry'
import type { Entry, Home as Closing } from './security/auth'
import type { Keys } from './security/keys'
import { createSafe, sealFolder } from './security/safe'
import { createCloudCopy } from './sync/cloudCopy'
import { PROJECT } from '@shared/project'
import { createRemote } from './sync/remote'
import { createSpeechEngine } from './voice/client'
import enginePath from './voice/engine?modulePath'
import { createVoiceFiles } from './voice/files'
import { createSpeechServer } from './voice/server'
import { createVoice } from './voice/voice'

import type { HomeServices } from './ipc/register'

/** The longer side of a preview, in pixels. */
const PREVIEW_SIDE = 480
const REMINDERS_EVERY_MS = 15_000
/** How often JAY asks whether the administrator changed something about this account. */
const STANDING_EVERY_MS = 60 * 60_000

/** A dialog of the operating system. Nothing in JAY's own window can press its buttons. */
export async function ask(window: BrowserWindow | null, from: string, { title, detail, yes }: { title: string; detail: string; yes: string }): Promise<boolean> {
  if (!window) return false
  const { response } = await dialog.showMessageBox(window, { type: 'warning', title: from, message: title, detail, buttons: ['Cancel', yes], defaultId: 0, cancelId: 0, noLink: true })
  return response === 1
}

interface Around {
  getWindow: () => BrowserWindow | null
  summon: () => void
  /** What all accounts on this computer use: voices and unpacked presets. */
  shared: string
  cipher: Cipher
  keys: Keys
  note: (type: EventType, detail?: string) => void
  confirmEmail: (email: string) => Promise<void>
  /** What JAY's first page has to know about this account. */
  link: { get: () => boolean; set: (change: { linked?: boolean; quiet?: boolean }) => Promise<void> }
  /** A skill of the user failed. */
  onSkillFault: (skill: { id: string; title: string }, message: string) => void
}

export interface Home extends Closing {
  services: HomeServices
  background: () => string
  mayUse: (type: 'video' | 'audio') => boolean
  stopEverything: () => void
  /** The window stopped working and starts again. */
  interrupted: () => void
  /** For the end of the program, when there is no time to wait. */
  closeNow: () => void
}

/** Everything JAY does for one account. It starts when they sign in and is gone when they sign out. */
export async function openHome(entry: Entry, { getWindow, summon, shared, cipher, keys, note, confirmEmail, link, onSkillFault }: Around): Promise<Home> {
  const { folder, seal } = entry
  const safe = createSafe(folder, seal, () => note('damaged'))
  // Unpacked from OrcaSlicer, so there is nothing private in it and it can be made again.
  await rm(join(folder, 'forge', 'presets'), { recursive: true, force: true })
  await sealFolder(folder, safe)
  const file = (name: string): ReturnType<typeof safe.json> => safe.json(join(folder, name))

  const approve = (from: string, question: { title: string; detail: string; yes: string }): Promise<boolean> => ask(getWindow(), from, question)

  const settings = await createSettingsStore(file('settings.json'))
  const choices = await createChoiceStore(file('plan.json'))
  const isLocalOnly = (): boolean => settings.get().localOnly
  const service = createRemote({ project: PROJECT, vault: await createVault(file('cloud-copy.json'), cipher, seal), mayConnect: () => !isLocalOnly() })
  const admin = await createAdmin({ remote: service, file: file('standing.json'), now: Date.now })
  const plan = createPlan({ now: Date.now, picked: () => choices.get()?.plan ?? null, standing: admin.standing, ...previewOf(app.isPackaged ? undefined : process.env['JAY_PREVIEW_PLAN'], Date.now()) })
  const background = (): string => {
    const { theme } = settings.get().look
    return THEMES.find(({ id }) => id === theme)?.background ?? THEMES[0].background
  }
  const library = await createLibraryStore(join(folder, 'library'), safe)
  const assets = await createAssetStore(join(folder, 'assets'), safe, library.needs)
  const steps = createStepStore(join(folder, 'steps'), safe)
  const run = createRunner({
    scripts: join(app.getAppPath(), 'resources', 'engineering'),
    temporary: join(folder, 'jobs')
  })
  // Left behind when JAY was closed in the middle of a job.
  await rm(join(folder, 'jobs'), { recursive: true, force: true })
  await mkdir(join(folder, 'jobs'), { recursive: true })
  const slice = createSlice(join(folder, 'jobs'))
  const toolbox = await createToolbox(file('engineering.json'), run, createSlicerCheck(slice))
  const workshop = createWorkshop({ run, toolbox, steps, createEngine: () => createCadEngine((options) => createCadWorker(options)) })
  const readableClipboard = {
    read: () => clipboard.readText(),
    clear: async (key: string) => {
      if ((await clipboard.readText()).trim() === key) clipboard.clear()
    }
  }
  const slicerCommand = (): Promise<string> => toolbox.command('orcaslicer')
  const forge = createForge({
    store: await createForgeStore(join(folder, 'forge'), safe),
    vault: await createVault(file('forge/credentials.json'), cipher, seal),
    http,
    clipboard: readableClipboard,
    compute: createCompute(() => createForgeWorker({})),
    slicer: { command: slicerCommand, slice, presets: createPresets(createPresetPlaces(slicerCommand, join(shared, 'cache', 'presets'))) },
    approve: (question) => approve('JAY Forge', question),
    requireMachines: () => {
      const reason = admin.blockedIntegration('machines')
      if (reason) throw new PlanError(reason)
      plan.require('machines')
    },
    now: () => new Date()
  })
  // What is stopped while signing out must not show its list to whoever comes next.
  let isLeft = false
  const mediaFiles = await createMediaFiles(join(shared, 'media'), { packs: packsFor(process.platform, process.arch), mayDownload: () => !isLocalOnly() })
  const media = createMediaStudio({
    engine: createMediaEngine({ path: mediaFiles.path, temporary: join(folder, 'jobs') }),
    files: mediaFiles,
    store: await createMediaStore(join(folder, 'media'), safe),
    unsupported: unsupportedHere(),
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    requirePlan: () => plan.require('media'),
    limits: () => plan.access().limits.media,
    beyond: (what) => new PlanError(`${what} belong to a larger plan. See Settings, Online account and plans.`),
    shrink: (png) => {
      const picture = nativeImage.createFromBuffer(Buffer.from(png))
      return picture.resize(picture.getAspectRatio() > 1 ? { width: PREVIEW_SIDE } : { height: PREVIEW_SIDE }).toJPEG(82)
    },
    saveFile: async (name, kind, content) => {
      const window = getWindow()
      const filter = kind === 'picture' ? { name: 'Picture (PNG)', extensions: ['png'] } : { name: 'Video (WebM)', extensions: ['webm'] }
      const chosen = window ? (await dialog.showSaveDialog(window, { title: 'Save', defaultPath: name, filters: [filter] })).filePath : ''
      if (!chosen) return false
      await writeFile(chosen, await content())
      return true
    },
    stayAwake: () => {
      const id = powerSaveBlocker.start('prevent-app-suspension')
      return () => powerSaveBlocker.stop(id)
    },
    emit: (state) => {
      if (!isLeft) getWindow()?.webContents.send(IPC.mediaEvent, state)
    },
    now: Date.now
  })
  const telemetry = createTelemetry(shared)
  const voice = createVoice({
    engine: createSpeechEngine(() =>
      helper(enginePath, { serviceName: 'JAY speech', stdio: 'ignore' })
    ),
    files: await createVoiceFiles(join(shared, 'voice'), { mayDownload: () => !isLocalOnly() }),
    server: createSpeechServer(() => settings.get().speechEndpoint, isLocalOnly),
    settings: () => settings.get().voice,
    detectors: unpacked('voice'),
    emit: (event) => getWindow()?.webContents.send(IPC.voiceEvent, event)
  })
  const cloud = createCloud({
    adapters: createAdapters(createBrowserFetch()),
    vault: await createVault(file('credentials.json'), cipher, seal),
    config: await createCloudConfig(file('connections.json')),
    usage: await createUsageStore(file('usage.json'), () => new Date()),
    requests: await createRequestLog(file('requests.json'), () => new Date()),
    clipboard: readableClipboard,
    mayConnect: () => !isLocalOnly(),
    blocked: admin.blockedProvider
  })
  const rules = await createRuleStore(file('computer.json'))
  const pick = async (options: Electron.OpenDialogOptions): Promise<string[]> => {
    const window = getWindow()
    return window ? (await dialog.showOpenDialog(window, options)).filePaths : []
  }
  const computer = createComputerDesk({
    rules,
    places: createPlaces(() => rules.get().folders),
    apps: createApps({ platform: process.platform, openShortcut: shell.openPath }),
    log: await createActivityLog(file('activity.json'), Date.now),
    reminders: await createReminders(file('reminders.json'), Date.now),
    screen: createScreen(() => getWindow()?.getMediaSourceId()),
    read: createReadDocument(() => helper(documentReader, { serviceName: 'JAY documents', stdio: 'ignore', env: {}, execArgv: ['--max-old-space-size=1024'] })),
    system: {
      openPath: (path) => shell.openPath(path),
      showInFolder: (path) => shell.showItemInFolder(path),
      openWebsite: (address) => shell.openExternal(address),
      pickFolder: async () => (await pick({ title: 'Choose a folder for JAY', properties: ['openDirectory'] }))[0] ?? null,
      pickDocuments: () => pick({ title: 'Choose documents for JAY', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Documents', extensions: [...READABLE] }] }),
      approve: (question) => approve('JAY', question)
    },
    localOnly: isLocalOnly,
    own: shared,
    emit: (state) => getWindow()?.webContents.send(IPC.computerEvent, { type: 'state', state } satisfies ComputerEvent),
    now: Date.now
  })
  const remind = async (): Promise<void> => {
    for (const reminder of await computer.checkReminders()) {
      const notification = new Notification({ title: 'JAY', body: reminder.text })
      notification.on('click', summon)
      notification.show()
    }
  }
  const remindSafely = (): void => void remind().catch((error: unknown) => console.warn('[jay] could not check the reminders', error))
  const reminding = setInterval(remindSafely, REMINDERS_EVERY_MS)
  powerMonitor.on('resume', remindSafely)

  const provider = createRouter(createOllamaProvider(settings.get), cloud, settings.get)
  const council = createCouncil({
    provider,
    memories: library.memoriesFor,
    shareMemories: () => settings.get().shareMemories,
    fallback: () => settings.get().smart.fallback,
    priceOf: cloud.priceOf,
    now: () => new Date()
  })
  const skillStore = await createSkillStore(join(folder, 'skills'), safe)
  const sandbox = createSandbox(() => helper(skillWorker, { serviceName: 'JAY skill', stdio: 'ignore', env: {}, execArgv: SANDBOX_ARGS }))
  const npm = createNpm({ fetch: globalThis.fetch, archives: skillStore.archives, localOnly: isLocalOnly, blocked: () => admin.blockedIntegration('packages') })
  const bundler = createBundler(join(folder, 'jobs'))
  const skills = createSkillsDesk({
    store: skillStore,
    inventor: createInventor({
      provider, npm, bundler, sandbox, now: Date.now,
      council: { run: (id, question, seating, emit) => council.run({ id, question, ...seating }, emit), cancel: council.cancel }
    }),
    npm,
    sandbox,
    send: createSend(),
    localOnly: isLocalOnly,
    approve: (question) => approve('JAY Skill Inventor', question),
    system: {
      pickFile: async () => {
        const [path] = await pick({ title: 'Choose a file for this skill', properties: ['openFile'] })
        if (!path) return null
        if ((await stat(path)).size > SKILL_LIMITS.fileBytes) throw new SkillError(`A skill takes files up to ${SKILL_LIMITS.fileBytes / 1024 / 1024} MB.`)
        return { path, bytes: await readFile(path) }
      },
      saveFile: async (name, bytes) => {
        const window = getWindow()
        const chosen = window ? (await dialog.showSaveDialog(window, { title: 'Save', defaultPath: name })).filePath : ''
        if (!chosen) return false
        await writeFile(chosen, bytes)
        return true
      }
    },
    note,
    onFault: onSkillFault,
    emit: (event) => getWindow()?.webContents.send(IPC.skillsEvent, event),
    now: Date.now
  })

  const assistant = createAssistant({
    provider,
    invented: skills,
    skills: createSkills({
      telemetry,
      provider,
      automatic: () => {
        const { mode, smart } = settings.get()
        return mode === 'smart' && !smart.pinned
      },
      invented: () => skills.usable().map(({ card }) => card)
    }),
    settings: settings.get,
    priceOf: cloud.priceOf,
    computer,
    recall: (question, conversation) => (settings.get().recall ? library.recall(question, conversation) : null),
    systemPrompt: (model, { spoken, looking, reading, question, past }) =>
      buildSystemPrompt({
        model,
        spoken,
        looking,
        reading,
        memories: library.memoriesFor(question),
        skills: skills.usable().slice(0, 20).map(({ card }) => `/${card.command}: ${card.about}`),
        past,
        shareMemories: settings.get().shareMemories,
        personality: settings.get().personality,
        now: new Date()
      })
  })

  const stopEverything = (): void => {
    assistant.cancelAll()
    council.cancelAll()
    voice.stop()
    workshop.cancelAll()
    media.cancel()
    forge.cancelAll()
    computer.forget()
    skills.cancelAll()
  }

  const remote = {
    ...service,
    signOutEverywhere: async () => {
      await service.signOutEverywhere()
      await admin.forget()
    },
    signOut: async () => {
      if (await service.account().catch(() => null)) note('online-out')
      await service.signOut()
      await admin.forget()
      await choices.leave(Date.now())
    }
  }
  // Without an answer the last one holds, so nothing depends on being online.
  const refreshStanding = async (): Promise<void> => {
    if (!isLocalOnly()) await admin.refresh().catch(() => undefined)
  }
  void refreshStanding()
  const askingStanding = setInterval(() => void refreshStanding(), STANDING_EVERY_MS)
  const account = createAccount({
    remote,
    choices,
    openBrowser: (address) => shell.openExternal(address),
    // Having an account must not send anyone's library anywhere. They switch the copy on themselves.
    linked: { get: link.get, set: (linked) => link.set({ linked }) },
    onSignIn: async ({ email, confirmed, isNew }) => {
      note('online-in')
      if (isNew) await settings.update({ cloudCopy: { ...settings.get().cloudCopy, auto: false } })
      if (confirmed) await confirmEmail(email)
      await refreshStanding()
    },
    rules: plan.access,
    now: Date.now
  })
  const desk = createDesk({
    library,
    portable: createPortable({ library, assets, steps, skills: skillStore, seal, keys, account: { id: entry.id, locks: entry.locks }, temporary: () => join(folder, 'jobs', `${randomUUID()}.db`) }),
    assets,
    steps,
    folder: join(folder, 'library'),
    getWindow,
    stopEverything,
    leaveCloud: () => remote.signOut(),
    isInCloud: async () => (await remote.account().catch(() => null)) !== null,
    note
  })
  const cloudCopy = createCloudCopy({
    remote, library, inTurn: desk.inTurn, now: Date.now,
    settings: () => settings.get().cloudCopy,
    blocked: () => admin.blockedIntegration('cloud-copy'),
    approve: () => approve('JAY', { title: 'Delete your cloud copy?', detail: 'Everything JAY stored in your online account goes. What is on this computer and on your others stays.\n\nThe account itself stays too. You can delete it on JAY’s web page.\n\nThis can’t be undone.', yes: 'Delete it' })
  })

  const downloads = createModelDownloads(provider)
  let summonKeys = ''
  let summonTaken = false
  const bindSummon = (): void => {
    if (summonKeys) globalShortcut.unregister(summonKeys)
    summonKeys = toAccelerator(keysOf('summon', settings.get().shortcuts))
    summonTaken = summonKeys !== '' && !globalShortcut.register(summonKeys, summon)
    if (summonTaken) console.warn(`[jay] ${summonKeys} is taken by another application`)
  }
  const tellQuiet = (): void => void link.set({ quiet: isLocalOnly() }).catch(() => undefined)
  tellQuiet()
  settings.onChange((now, before) => {
    if (now.localOnly !== before.localOnly) tellQuiet()
    if (now.shortcuts !== before.shortcuts) bindSummon()
    if (now.look !== before.look) getWindow()?.setBackgroundColor(background())
    if (now.localOnly && !before.localOnly) {
      // Whatever was on its way out or in stops now. A reply that runs here has to be asked for again.
      assistant.cancelAll()
      council.cancelAll()
      skills.cancelAll()
      downloads.cancel()
      voice.cancelInstall()
      media.cancelInstall()
    }
  })

  bindSummon()
  desk.tend()
  // A moment later, so that the window can show what was missed too.
  const firstReminder = setTimeout(remindSafely, 1500)
  getWindow()?.setBackgroundColor(background())

  const letGo = (): void => {
    isLeft = true
    clearTimeout(firstReminder)
    clearInterval(reminding)
    clearInterval(askingStanding)
    powerMonitor.off('resume', remindSafely)
    if (summonKeys) globalShortcut.unregister(summonKeys)
    downloads.cancel()
    voice.cancelInstall()
    media.cancelInstall()
    account.cancel()
    stopEverything()
    workshop.close()
  }

  return {
    services: { assistant, council, provider, downloads, cloud, voice, desk, cloudCopy, account, admin, computer, skills, assets, media, toolbox, workshop, forge, settings, plan, summonTaken: () => summonTaken, telemetry, note },
    background,
    mayUse: (type) => settings.get()[type === 'video' ? 'allowCamera' : 'allowMicrophone'],
    stopEverything,
    interrupted: library.interrupted,
    async close() {
      letGo()
      // The server ends it by itself within a day, so nobody waits for it for long.
      await Promise.race([account.leave().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3000))])
      await desk.close()
      await bundler.close()
      await rm(join(folder, 'jobs'), { recursive: true, force: true })
    },
    closeNow() {
      letGo()
      desk.closeNow()
    }
  }
}
