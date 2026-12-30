import { app, BrowserWindow, dialog, powerMonitor } from 'electron'
import { chmod, mkdir } from 'node:fs/promises'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { join, relative, sep } from 'node:path'
import { RELEASE } from '@shared/about'
import { IPC } from '@shared/ipc'
import { THEMES } from '@shared/look'
import { hash } from '../../launcher/updates.cjs'
import { createPortal } from './account/portal'
import { createSystemCipher } from './cloud/systemCipher'
import { ask, openHome, type Home } from './home'
import { registerAuth } from './ipc/auth'
import { createGate, registerHome, registerWindow } from './ipc/register'
import { LibraryError } from './memory/database'
import { claimScheme } from './page'
import { createAuth } from './security/auth'
import { readChecks } from './security/checks'
import { openDevice } from './security/device'
import { createKeys } from './security/keys'
import { createSecurityLog } from './security/log'
import { createRegistry, hasAccounts } from './security/registry'
import { createJsonFile } from './services/jsonFile'
import { registerRecovery, registerUltron } from './ipc/ultron'
import { PROJECT } from '@shared/project'
import { createPocket, createRemote } from './sync/remote'
import { createUltron } from './ultron/service'
import { registerUpdate } from './ipc/update'
import { createBrowserFetch } from './cloud/browserFetch'
import { PROGRAM } from './services/resources'
import { createUpdater } from './update/service'
import { ADDRESS, INSTALLED, KEY, SUMS, updates } from './update/source'
import { createMainWindow } from './window'

const TICK_MS = 5000
/** Node gives an address a quarter of a second to answer. Slow Wi-Fi and phone hotspots need longer. */
const CONNECT_MS = 2500
/** What the launcher did just before this start. */
const RECENT_MS = 60_000
/** Signing in comes first, looking for a newer JAY later. */
const FIRST_LOOK_MS = 20_000
const LOOK_EVERY_MS = 12 * 60 * 60_000

setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_MS)

let mainWindow: BrowserWindow | null = null
/** What belongs to whoever is signed in. */
let home: Home | null = null
let onBlocked = (): void => undefined

let flushed = (): void => undefined
const flush = (): Promise<void> =>
  new Promise((resolve) => {
    if (!mainWindow || mainWindow.webContents.isCrashed()) return resolve()
    flushed = resolve
    mainWindow.webContents.send(IPC.authEnding)
  })

/** First of all, so that it also hears what goes wrong while JAY starts. */
const ultron = createUltron({
  getWindow: () => mainWindow,
  approve: (question) => ask(mainWindow, 'ULTRON', question),
  flush,
  reload() {
    home?.interrupted()
    mainWindow?.webContents.reload()
  }
})

function openWindow(): void {
  mainWindow = createMainWindow({
    background: home?.background() ?? THEMES[0].background,
    // Signed out, nobody can say yes to the camera or the microphone.
    mayUse: (type) => home?.mayUse(type) ?? false,
    onBlocked: () => onBlocked(),
    hidden: ultron.checking !== null,
    isGenuine: (path, content) => !SUMS || SUMS.get(relative(PROGRAM, path).replaceAll(sep, '/')) === hash(content)
  })
  ultron.watch(mainWindow)
  mainWindow.on('closed', () => {
    mainWindow = null
    // With the window gone nobody reads the replies, and paid ones cost money.
    home?.stopEverything()
  })
  mainWindow.webContents.on('render-process-gone', () => home?.stopEverything())
}

function summon(): void {
  if (!mainWindow) return openWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** Before the window exists, so the dialog stands alone. */
async function retryKey(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'warning', title: 'JAY', message: 'JAY can’t get its key from this computer’s credential store',
    detail: 'The store may be locked or still starting. Unlock it, then try again.\n\nGoing on makes a new key. Everyone keeps their work and password, but the security log starts again and the administrator has to enter their recovery code.',
    buttons: ['Try again', 'Quit', 'Make a new key'], defaultId: 0, cancelId: 1, noLink: true
  })
  if (response === 1) app.exit(0)
  return response !== 2
}

async function start(): Promise<void> {
  await app.whenReady()

  const dataFolder = app.getPath('userData')
  await mkdir(join(dataFolder, 'security'), { recursive: true, mode: 0o700 })
  // Other users of this computer have no business in here.
  await chmod(dataFolder, 0o700)
  const security = (name: string): string => join(dataFolder, 'security', name)
  const cipher = createSystemCipher()
  const keys = createKeys()
  const isNew = !(await hasAccounts(dataFolder))
  const device = await openDevice(createJsonFile(security('device.json')), cipher, isNew, retryKey)
  const log = await createSecurityLog(
    createJsonFile(security('log.json'), { close: (text) => device.seal.close(Buffer.from(text, 'utf8'), 'log'), open: (content) => device.seal.open(content, 'log').toString('utf8') }),
    Date.now, isNew
  )
  onBlocked = () => log.add('blocked-page')

  // The launcher may have put an earlier version back. That belongs in the log, whoever signs in.
  const { last } = ultron.guard.state()
  if (last && last.at > Date.now() - RECENT_MS && last.what !== 'safe') log.add(last.what === 'undone' ? 'repair-undone' : 'version-restored', { detail: 'By JAY itself, because it didn’t start' })
  const repairs = await ultron.open(device.seal)

  const getWindow = (): BrowserWindow | null => mainWindow
  const onStranger = (channel: string): void => log.add('blocked-call', { detail: channel })
  const { onCall, onFault } = ultron
  const always = createGate({ getWindow, onStranger, onCall, onFault })
  const whileSignedIn = createGate({ getWindow, onStranger, onCall, onFault })

  const updater = createUpdater({
    updates, address: ADDRESS, key: KEY, installed: INSTALLED, version: RELEASE.version, program: PROGRAM,
    fetch: createBrowserFetch(),
    // Signed out, nobody's settings say that JAY may ask anything.
    isLocalOnly: () => home?.services.settings.get().localOnly ?? true,
    emit: (view) => { if (home) mainWindow?.webContents.send(IPC.updateEvent, view) },
    restart: ultron.restart
  })
  const lookQuietly = (): void => {
    const settings = home?.services.settings.get()
    if (settings?.autoUpdate && !settings.localOnly && Date.now() - (updater.view().lookedAt ?? 0) > LOOK_EVERY_MS) void updater.look()
  }

  const auth = createAuth({
    root: dataFolder,
    registry: await createRegistry(dataFolder, device),
    device, log, keys,
    now: Date.now,
    async open(entry) {
      const opened = await openHome(entry, {
        getWindow, summon, cipher, keys, shared: dataFolder,
        note: (type, detail) => log.add(type, { account: entry.id, ...(detail === undefined ? {} : { detail }) }),
        confirmEmail: (email) => auth.confirmEmail(email),
        link: { get: () => portal.isLinked(entry.email), set: (change) => portal.link(entry.email, change) },
        onSkillFault: (skill, message) => ultron.recorder.note({ kind: 'skill', message, skill })
      })
      home = opened
      registerHome(whileSignedIn, opened.services)
      const { provider, council, settings, plan, note } = opened.services
      registerUpdate(whileSignedIn.handle, updater)
      settings.onChange(({ localOnly }) => { if (localOnly) updater.cancel() })
      const firstLook = setTimeout(lookQuietly, FIRST_LOOK_MS)
      registerUltron(whileSignedIn.handle, repairs, entry.isAdmin, plan.requireSeats)
      ultron.serve({
        provider, note, isAdmin: entry.isAdmin,
        localOnly: () => settings.get().localOnly,
        council: { run: (id, question, seating, emit) => council.run({ id, question, ...seating }, emit), cancel: council.cancel }
      })
      return {
        close: async () => {
          // First, so nothing new can start while the rest ends.
          whileSignedIn.close()
          clearTimeout(firstLook)
          updater.cancel()
          ultron.serve(null)
          home = null
          await opened.close()
        }
      }
    },
    flush,
    startAfresh: () => mainWindow?.webContents.reload(),
    approve: (question) => ask(mainWindow, 'JAY', question),
    checks: () => readChecks({ window: mainWindow, device, isPackaged: app.isPackaged })
  })

  const portal = await createPortal({
    auth,
    remote: createRemote({ project: PROJECT, vault: createPocket(), mayConnect: () => true }),
    file: createJsonFile(security('door.json'), { close: (text) => device.seal.close(Buffer.from(text, 'utf8'), 'door'), open: (content) => device.seal.open(content, 'door').toString('utf8') }),
    opened: () => home?.services.account ?? null,
    now: Date.now
  })

  registerWindow(always.handle)
  registerRecovery(always, { recorder: ultron.recorder, guard: ultron.guard, onReady: ultron.ready })
  registerAuth(always.handle, auth, portal, () => flushed())
  openWindow()
  const tick = (): void => void auth.tick(powerMonitor.getSystemIdleTime()).catch((error: unknown) => console.error('[jay] Signing out failed', error))
  setInterval(tick, TICK_MS)
  powerMonitor.on('resume', tick)
  setInterval(lookQuietly, 30 * 60_000)

  app.on('activate', summon)
  app.on('second-instance', summon)
  app.on('will-quit', () => home?.closeNow())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

// Every window and every page in it runs in Chromium's sandbox, whatever its own settings say.
app.enableSandbox()
claimScheme()
app.on('web-contents-created', (_, contents) => {
  // JAY has one window with one page. Anything else that appears can't open or load anything.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
})

if (app.requestSingleInstanceLock()) {
  start().catch((error: unknown) => {
    console.error('[jay] failed to start', error)
    // A full disk or a second copy says nothing against this build.
    if (error instanceof LibraryError) ultron.guard.ended()
    if (ultron.checking) return app.exit(1)
    dialog.showErrorBox('JAY can’t start', error instanceof LibraryError ? error.message : 'JAY couldn’t open its files. Nothing was changed. Close other copies of JAY and check that there’s room on the disk, then try again.')
    app.exit(1)
  })
} else {
  app.quit()
}
