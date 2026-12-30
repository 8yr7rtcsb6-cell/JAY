import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import type { Updater } from '../update/service'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

/** The window can ask for a look and say yes. What is fetched, and from where, isn't its business. */
export function registerUpdate(handle: Handle, updater: Updater): void {
  handle(IPC.updateState, () => updater.view())
  handle(IPC.updateLook, () => updater.look())
  handle(IPC.updateInstall, () => updater.install())
  handle(IPC.updateSeen, () => updater.seen())
}
