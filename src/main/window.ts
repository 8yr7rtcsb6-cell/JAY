import { app, BrowserWindow, shell, systemPreferences } from 'electron'
import { join } from 'node:path'
import { PAGE, servePage } from './page'
import { PROGRAM } from './services/resources'

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen', 'media'])

/** The user's own switches for the camera and the microphone. */
export type MediaRule = (type: 'video' | 'audio') => boolean

/** macOS asks the user once per app. Other systems have no per-app prompt. */
async function askForMedia(types: readonly ('video' | 'audio')[], mayUse: MediaRule): Promise<boolean> {
  if (types.some((type) => !mayUse(type))) return false
  if (process.platform !== 'darwin') return true
  for (const type of types) {
    const kind = type === 'video' ? 'camera' : 'microphone'
    if (!(await systemPreferences.askForMediaAccess(kind))) return false
  }
  return true
}

/**
 * The window only loads what comes with the app. All network calls belong to the main process, so
 * nothing in the interface can send anything out, not even a dependency that would like to.
 */
export function mayLoad(url: string, devServerUrl: string | undefined): boolean {
  const { protocol, host } = new URL(url)
  if (['data:', 'blob:', 'devtools:'].includes(protocol) || (protocol === 'jay-app:' && host === 'window')) return true
  return devServerUrl !== undefined && ['http:', 'ws:'].includes(protocol) && host === new URL(devServerUrl).host
}

function openExternally(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

/** Whether a message or a request for the camera comes from JAY's own page. */
export function isOwnPage(url: string): boolean {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (devServerUrl && !app.isPackaged) return URL.canParse(url) && new URL(url).origin === new URL(devServerUrl).origin
  return url.split(/[?#]/)[0] === PAGE
}

interface Options {
  background: string
  mayUse: MediaRule
  /** Something tried to take the window elsewhere. */
  onBlocked: (address: string) => void
  /** ULTRON only wants to know whether it comes up. */
  hidden?: boolean
  /** Whether a file of the window is still the one that was released. */
  isGenuine?: (path: string, content: Uint8Array) => boolean
}

export function createMainWindow({ background, mayUse, onBlocked, hidden = false, isGenuine }: Options): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    title: 'JAY',
    backgroundColor: background,
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
      spellcheck: false,
      // "Hey JAY" gets a spoken answer, also when nobody clicked anything yet.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  const { webContents } = window
  // Only while developing. A packaged JAY never loads its window from an address in the environment.
  const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
  if (!webContents.session.protocol.isProtocolHandled('jay-app')) servePage(webContents.session, join(PROGRAM, 'out', 'renderer'), isGenuine)
  webContents.session.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !mayLoad(url, devServerUrl) })
  )
  // Chromium downloads spelling dictionaries from Google unless the session opts out too.
  webContents.session.setSpellCheckerEnabled(false)
  if (!isMac) webContents.session.setSpellCheckerLanguages([])
  // The app window only ever shows the app. Links open in the user's browser.
  webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url)
    return { action: 'deny' }
  })
  webContents.on('will-navigate', (event) => {
    if (event.url === webContents.getURL()) return // dev-server full reload
    event.preventDefault()
    onBlocked(event.url)
    openExternally(event.url)
  })
  webContents.on('will-redirect', (event) => event.preventDefault())
  webContents.on('will-attach-webview', (event) => event.preventDefault())
  webContents.session.setPermissionRequestHandler((_, permission, callback, details) => {
    if (!isOwnPage(details.requestingUrl)) callback(false)
    else if (permission === 'media' && 'mediaTypes' in details) {
      askForMedia(details.mediaTypes ?? [], mayUse).then(callback, () => callback(false))
    } else {
      callback(ALLOWED_PERMISSIONS.has(permission))
    }
  })
  webContents.session.setPermissionCheckHandler((_, permission) =>
    ALLOWED_PERMISSIONS.has(permission)
  )

  if (!hidden) window.once('ready-to-show', () => window.show())

  if (devServerUrl) void window.loadURL(devServerUrl)
  else void window.loadURL(PAGE)

  return window
}
