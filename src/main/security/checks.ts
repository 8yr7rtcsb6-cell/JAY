import { app, type BrowserWindow } from 'electron'
import { constants } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { Check } from '@shared/security'
import { isOwnPage } from '../window'
import type { Device } from './device'
import { newKey } from './keys'
import { createSeal, SealError } from './seal'

/** Looked up each time, never assumed. */
export async function readChecks({ window, device, isPackaged }: { window: BrowserWindow | null; device: Device; isPackaged: boolean }): Promise<Check[]> {
  // Electron has this at run time but not in its types.
  const contents = window?.webContents as (BrowserWindow['webContents'] & { getLastWebPreferences?: () => Electron.WebPreferences | null }) | undefined
  const settings = contents?.getLastWebPreferences?.()
  const isolated = settings?.contextIsolation === true && settings.nodeIntegration !== true && settings.sandbox === true && settings.webSecurity !== false
  // Asks the page itself, because the settings only say what was meant.
  const reach = await window?.webContents.executeJavaScript('typeof require === "undefined" && typeof process === "undefined"').catch(() => false)
  const policy = await window?.webContents.executeJavaScript('fetch(location.href).then((page) => page.headers.get("content-security-policy") ?? "")').catch(() => '')
  const hasPolicy = typeof policy === 'string' && policy.includes("default-src 'none'")
  const folder = await stat(app.getPath('userData'))
  const isPrivate = process.platform === 'win32' || (folder.mode & (constants.S_IRWXG | constants.S_IRWXO)) === 0
  return [
    { id: 'encryption', label: 'Encryption', ok: encryptionWorks(), detail: 'AES-256-GCM. Just now it opened its own test text, and refused the same text after one bit was changed.' },
    {
      id: 'store', label: 'Computer’s own key', ok: device.inSystem,
      detail: device.inSystem ? 'Kept in this system’s credential store.' : 'This system has no credential store JAY can use, so the key for the security log and roles is in a file only you can read. Your work isn’t affected: only your password opens it. On Linux, GNOME Keyring or KWallet fixes this.'
    },
    { id: 'window', label: 'Window is closed off', ok: isolated && reach === true, detail: isolated && reach === true ? 'The interface runs in a sandbox and can’t reach files or programs by itself.' : 'The interface has more access than it should. Reinstall JAY.' },
    {
      id: 'content', label: 'Only JAY’s own content', ok: hasPolicy && isOwnPage(window?.webContents.getURL() ?? ''),
      detail: hasPolicy ? 'The window loads nothing from the internet and runs no foreign scripts.' : 'The strict content policy is off. That is normal only while developing JAY.'
    },
    { id: 'folder', label: 'Data folder is private', ok: isPrivate, detail: process.platform === 'win32' ? 'It is in your own Windows profile.' : isPrivate ? 'Other users of this computer can’t open it.' : 'Other users of this computer can open it. Restart JAY to correct that.' },
    { id: 'packaged', label: 'Release version', ok: isPackaged, detail: isPackaged ? 'Developer tools are off.' : 'This is a development version, so developer tools are on.' }
  ]
}

function encryptionWorks(): boolean {
  const key = newKey()
  const seal = createSeal(key)
  const sealed = seal.closeText('JAY', 'check')
  const broken = seal.close(Buffer.from('JAY'), 'check')
  broken[broken.length - 1] = (broken.at(-1) ?? 0) ^ 1
  try {
    if (seal.openText(sealed, 'check') !== 'JAY') return false
    seal.open(broken, 'check')
    return false
  } catch (error) {
    return error instanceof SealError
  } finally {
    seal.forget()
    key.fill(0)
  }
}
