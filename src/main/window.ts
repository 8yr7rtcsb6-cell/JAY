import { BrowserWindow, shell, systemPreferences } from 'electron'
import { join } from 'node:path'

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
  if (['file:', 'data:', 'blob:', 'devtools:'].includes(protocol)) return true
  return devServerUrl !== undefined && ['http:', 'ws:'].includes(protocol) && host === new URL(devServerUrl).host
}

function openExternally(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

export function createMainWindow({ background, mayUse }: { background: string; mayUse: MediaRule }): BrowserWindow {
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
      spellcheck: false,
      // "Hey JAY" gets a spoken answer, also when nobody clicked anything yet.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  const { webContents } = window
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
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
    openExternally(event.url)
  })
  webContents.session.setPermissionRequestHandler((_, permission, callback, details) => {
    if (permission === 'media' && 'mediaTypes' in details) {
      askForMedia(details.mediaTypes ?? [], mayUse).then(callback, () => callback(false))
    } else {
      callback(ALLOWED_PERMISSIONS.has(permission))
    }
  })
  webContents.session.setPermissionCheckHandler((_, permission) =>
    ALLOWED_PERMISSIONS.has(permission)
  )

  window.once('ready-to-show', () => window.show())

  if (devServerUrl) void window.loadURL(devServerUrl)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))

  return window
}
