import { app, BrowserWindow, clipboard, dialog, globalShortcut, Notification, powerMonitor, shell, utilityProcess } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ComputerEvent } from '@shared/computer'
import { READABLE } from '@shared/computerWords'
import { IPC } from '@shared/ipc'
import { THEMES } from '@shared/look'
import { keysOf, toAccelerator } from '@shared/shortcuts'
import { createAssetStore } from './assets/store'
import { createAssistant } from './assistant/assistant'
import { createModelDownloads } from './assistant/downloads'
import { buildSystemPrompt } from './assistant/persona'
import { createOllamaProvider } from './assistant/providers/ollama'
import { createRouter } from './assistant/providers/router'
import { createSkills } from './assistant/skills'
import { createAdapters } from './cloud/adapters'
import { createCloud } from './cloud/cloud'
import { createCloudConfig } from './cloud/config'
import { createSystemCipher } from './cloud/systemCipher'
import { createRequestLog } from './cloud/requests'
import { createUsageStore } from './cloud/usage'
import { createVault } from './cloud/vault'
import { createActivityLog } from './computer/activity'
import { createApps } from './computer/apps'
import { createComputerDesk } from './computer/desk'
import { createReadDocument } from './computer/documents/client'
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
import { registerIpc } from './ipc/register'
import { LibraryError } from './memory/database'
import { createDesk } from './memory/desk'
import { createPortable } from './memory/portable'
import { createLibraryStore } from './memory/store'
import { createAccount } from './account/account'
import { createChoiceStore } from './plan/choice'
import { createPlan, previewOf } from './plan/plan'
import { createJsonFile } from './services/jsonFile'
import { createSettingsStore } from './services/settings'
import { createTelemetry } from './services/telemetry'
import { createCloudCopy } from './sync/cloudCopy'
import { PROJECT } from './sync/project'
import { createRemote } from './sync/remote'
import { createSpeechEngine } from './voice/client'
import enginePath from './voice/engine?modulePath'
import { createVoiceFiles } from './voice/files'
import { createSpeechServer } from './voice/server'
import { createVoice } from './voice/voice'
import { createMainWindow } from './window'

const REMINDERS_EVERY_MS = 15_000

let mainWindow: BrowserWindow | null = null

/** Ends every reply and stops listening. With the window gone nobody reads them, and paid ones cost money. */
let stopEverything = (): void => undefined

/** Called when the window stopped working. Everything up to the last moment is in the library. */
let markInterrupted = (): void => undefined
let crashes: number[] = []

function reopen(): void {
  crashes = [...crashes.filter((at) => Date.now() - at < 60_000), Date.now()]
  // Something is wrong for good, and starting over and over wouldn't help.
  if (crashes.length > 3) return
  markInterrupted()
  mainWindow?.webContents.reload()
}

/** Set once the settings are read. */
let windowOptions: () => Parameters<typeof createMainWindow>[0] = () => ({ background: THEMES[0].background, mayUse: () => false })

function openWindow(): void {
  mainWindow = createMainWindow(windowOptions())
  mainWindow.on('closed', () => {
    mainWindow = null
    stopEverything()
  })
  mainWindow.webContents.on('render-process-gone', (_, { reason }) => {
    stopEverything()
    if (reason !== 'clean-exit') reopen()
  })
}

function summon(): void {
  if (!mainWindow) return openWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** A dialog of the operating system. Nothing in JAY's own window can press its buttons. */
async function approve(from: string, { title, detail, yes }: { title: string; detail: string; yes: string }): Promise<boolean> {
  if (!mainWindow) return false
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: from, message: title, detail, buttons: ['Cancel', yes], defaultId: 0, cancelId: 0, noLink: true
  })
  return response === 1
}

async function start(): Promise<void> {
  await app.whenReady()

  const dataFolder = app.getPath('userData')
  const settings = await createSettingsStore(join(dataFolder, 'settings.json'))
  windowOptions = () => {
    const { theme } = settings.get().look
    return {
      background: THEMES.find(({ id }) => id === theme)?.background ?? THEMES[0].background,
      mayUse: (type) => settings.get()[type === 'video' ? 'allowCamera' : 'allowMicrophone']
    }
  }
  const choices = await createChoiceStore(createJsonFile(join(dataFolder, 'plan.json')))
  const plan = createPlan({ now: Date.now, picked: () => choices.get()?.plan ?? null, ...previewOf(app.isPackaged ? undefined : process.env['JAY_PREVIEW_PLAN'], Date.now()) })
  const isLocalOnly = (): boolean => settings.get().localOnly
  const library = await createLibraryStore(join(dataFolder, 'library'))
  const assets = await createAssetStore(join(dataFolder, 'assets'), library.needs)
  const steps = createStepStore(join(dataFolder, 'steps'))
  const run = createRunner({
    scripts: join(app.getAppPath(), 'resources', 'engineering'),
    temporary: join(dataFolder, 'jobs')
  })
  // Left behind when JAY was closed in the middle of a job.
  await rm(join(dataFolder, 'jobs'), { recursive: true, force: true })
  await mkdir(join(dataFolder, 'jobs'), { recursive: true })
  const slice = createSlice(join(dataFolder, 'jobs'))
  const toolbox = await createToolbox(createJsonFile(join(dataFolder, 'engineering.json')), run, createSlicerCheck(slice))
  const workshop = createWorkshop({ run, toolbox, steps })
  const readableClipboard = {
    read: () => clipboard.readText(),
    clear: async (key: string) => {
      if ((await clipboard.readText()).trim() === key) clipboard.clear()
    }
  }
  const slicerCommand = (): Promise<string> => toolbox.command('orcaslicer')
  const forge = createForge({
    store: await createForgeStore(join(dataFolder, 'forge')),
    vault: await createVault(join(dataFolder, 'forge', 'credentials.json'), createSystemCipher()),
    http,
    clipboard: readableClipboard,
    compute: createCompute(() => createForgeWorker({})),
    slicer: { command: slicerCommand, slice, presets: createPresets(createPresetPlaces(slicerCommand, join(dataFolder, 'forge', 'presets'))) },
    approve: (question) => approve('JAY Forge', question),
    requireMachines: () => plan.require('machines'),
    now: () => new Date()
  })
  const telemetry = createTelemetry(dataFolder)
  const voice = createVoice({
    engine: createSpeechEngine(() =>
      utilityProcess.fork(enginePath, [], { serviceName: 'JAY speech', stdio: 'ignore' })
    ),
    files: await createVoiceFiles(join(dataFolder, 'voice'), { mayDownload: () => !isLocalOnly() }),
    server: createSpeechServer(() => settings.get().speechEndpoint, isLocalOnly),
    settings: () => settings.get().voice,
    detectors: join(app.getAppPath(), 'resources', 'voice'),
    emit: (event) => mainWindow?.webContents.send(IPC.voiceEvent, event)
  })
  const cloud = createCloud({
    adapters: createAdapters(),
    vault: await createVault(join(dataFolder, 'credentials.json'), createSystemCipher()),
    config: await createCloudConfig(join(dataFolder, 'connections.json')),
    usage: await createUsageStore(join(dataFolder, 'usage.json'), () => new Date()),
    requests: await createRequestLog(join(dataFolder, 'requests.json'), () => new Date()),
    clipboard: readableClipboard,
    mayConnect: () => !isLocalOnly()
  })
  const rules = await createRuleStore(createJsonFile(join(dataFolder, 'computer.json'), { private: true }))
  const pick = async (options: Electron.OpenDialogOptions): Promise<string[]> => (mainWindow ? (await dialog.showOpenDialog(mainWindow, options)).filePaths : [])
  const computer = createComputerDesk({
    rules,
    places: createPlaces(() => rules.get().folders),
    apps: createApps({ platform: process.platform, openShortcut: shell.openPath }),
    log: await createActivityLog(createJsonFile(join(dataFolder, 'activity.json'), { private: true }), Date.now),
    reminders: await createReminders(createJsonFile(join(dataFolder, 'reminders.json'), { private: true }), Date.now),
    screen: createScreen(() => mainWindow?.getMediaSourceId()),
    read: createReadDocument(() => utilityProcess.fork(documentReader, [], { serviceName: 'JAY documents', stdio: 'ignore', env: {}, execArgv: ['--max-old-space-size=1024'] })),
    system: {
      openPath: (path) => shell.openPath(path),
      showInFolder: (path) => shell.showItemInFolder(path),
      openWebsite: (address) => shell.openExternal(address),
      pickFolder: async () => (await pick({ title: 'Choose a folder for JAY', properties: ['openDirectory'] }))[0] ?? null,
      pickDocuments: () => pick({ title: 'Choose documents for JAY', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Documents', extensions: [...READABLE] }] }),
      approve: (question) => approve('JAY', question)
    },
    localOnly: isLocalOnly,
    own: dataFolder,
    emit: (state) => mainWindow?.webContents.send(IPC.computerEvent, { type: 'state', state } satisfies ComputerEvent),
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
  setInterval(remindSafely, REMINDERS_EVERY_MS).unref()
  powerMonitor.on('resume', remindSafely)

  const provider = createRouter(createOllamaProvider(settings.get), cloud, settings.get)
  const assistant = createAssistant({
    provider,
    skills: createSkills({
      telemetry,
      provider,
      automatic: () => {
        const { mode, smart } = settings.get()
        return mode === 'smart' && !smart.pinned
      }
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
        past,
        shareMemories: settings.get().shareMemories,
        personality: settings.get().personality,
        now: new Date()
      })
  })

  const council = createCouncil({
    provider,
    memories: library.memoriesFor,
    shareMemories: () => settings.get().shareMemories,
    fallback: () => settings.get().smart.fallback,
    priceOf: cloud.priceOf,
    now: () => new Date()
  })
  stopEverything = () => {
    assistant.cancelAll()
    council.cancelAll()
    voice.stop()
    workshop.cancelAll()
    forge.cancelAll()
    computer.forget()
  }

  const service = createRemote({ project: PROJECT, vault: await createVault(join(dataFolder, 'cloud-copy.json'), createSystemCipher()), mayConnect: () => !isLocalOnly() })
  const remote = {
    ...service,
    signOut: async () => {
      await service.signOut()
      await choices.leave(Date.now())
    }
  }
  const account = createAccount({
    remote,
    choices,
    openBrowser: (address) => shell.openExternal(address),
    // Having an account must not send anyone's library anywhere. They switch the copy on themselves.
    onSignIn: () => settings.update({ cloudCopy: { ...settings.get().cloudCopy, auto: false } }),
    charging: plan.access().charging,
    now: Date.now
  })
  const desk = createDesk({
    library,
    portable: createPortable({ library, assets, steps, temporary: () => join(dataFolder, 'jobs', `${randomUUID()}.db`) }),
    assets,
    steps,
    folder: join(dataFolder, 'library'),
    getWindow: () => mainWindow,
    stopEverything: () => stopEverything(),
    leaveCloud: () => remote.signOut(),
    isInCloud: async () => (await remote.account().catch(() => null)) !== null
  })
  const cloudCopy = createCloudCopy({
    remote, library, inTurn: desk.inTurn, now: Date.now,
    settings: () => settings.get().cloudCopy,
    approve: () => approve('JAY', { title: 'Delete your cloud copy?', detail: 'Everything JAY stored in your Supabase account goes. What is on this computer and on your others stays.\n\nThe account itself stays too. You can delete it in the Supabase dashboard.\n\nThis can’t be undone.', yes: 'Delete it' })
  })
  markInterrupted = library.interrupted

  const downloads = createModelDownloads(provider)
  let summonKeys = ''
  let summonTaken = false
  const bindSummon = (): void => {
    if (summonKeys) globalShortcut.unregister(summonKeys)
    summonKeys = toAccelerator(keysOf('summon', settings.get().shortcuts))
    summonTaken = summonKeys !== '' && !globalShortcut.register(summonKeys, summon)
    if (summonTaken) console.warn(`[jay] ${summonKeys} is taken by another application`)
  }
  settings.onChange((now, before) => {
    if (now.shortcuts !== before.shortcuts) bindSummon()
    if (now.look !== before.look) mainWindow?.setBackgroundColor(windowOptions().background)
    if (now.localOnly && !before.localOnly) {
      // Whatever was on its way out or in stops now. A reply that runs here has to be asked for again.
      assistant.cancelAll()
      council.cancelAll()
      downloads.cancel()
      voice.cancelInstall()
    }
  })

  registerIpc({
    getWindow: () => mainWindow,
    assistant,
    council,
    provider,
    downloads,
    cloud,
    voice,
    desk,
    cloudCopy,
    account,
    computer,
    assets,
    toolbox,
    workshop,
    forge,
    settings,
    plan,
    summonTaken: () => summonTaken,
    telemetry
  })
  openWindow()
  desk.tend()
  // After the window is there, so that what was missed shows up in it too.
  mainWindow?.webContents.once('did-finish-load', remindSafely)

  bindSummon()

  app.on('activate', summon)
  app.on('second-instance', summon)
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    desk.close()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

if (app.requestSingleInstanceLock()) {
  start().catch((error: unknown) => {
    console.error('[jay] failed to start', error)
    dialog.showErrorBox('JAY can’t start', error instanceof LibraryError ? error.message : 'JAY couldn’t open its library. Nothing was changed. Close other copies of JAY and check that there’s room on the disk, then try again.')
    app.exit(1)
  })
} else {
  app.quit()
}
