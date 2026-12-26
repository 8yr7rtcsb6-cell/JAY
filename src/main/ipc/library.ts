import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import type { LibraryReply } from '@shared/library'
import { AssetError } from '../assets/check'
import { LibraryError } from '../memory/database'
import type { Desk } from '../memory/desk'
import {
  parseBackupName, parseFiling, parseFolderList, parseKeep, parsePicture, parseQuery, parseRef, parseRefs, parseSave, parseSecret, parseSession, parseVersion,
  parseWhat, parseWipe
} from '../memory/parse'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

const SQLITE_FULL = 13
/** What the disk says, in words. Null for a fault in JAY itself. */
function explain(error: unknown): string | null {
  if (error instanceof LibraryError || error instanceof AssetError) return error.message
  if (!(error instanceof Error)) return null
  if (('code' in error && error.code === 'ENOSPC') || ('errcode' in error && error.errcode === SQLITE_FULL)) return 'There’s no room left on this disk.'
  if ('code' in error && ['EACCES', 'EPERM', 'EROFS'].includes(String(error.code))) return 'JAY isn’t allowed to write there. Pick another folder.'
  return null
}

async function reply<T>(run: () => T | Promise<T>): Promise<LibraryReply<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    const message = explain(error)
    if (message === null) throw error
    return { ok: false, message }
  }
}
const nothing = async (work: Promise<void> | void): Promise<null> => {
  await work
  return null
}

export function registerLibrary(handle: Handle, desk: Desk): void {
  const { library } = desk
  handle(IPC.libraryLoad, () => library.load())
  handle(IPC.librarySave, (_, input) => desk.save(parseSave(input)))
  handle(IPC.librarySession, (_, input) => library.setSession(parseSession(input)))
  handle(IPC.libraryFolders, (_, input) => library.setFolders(parseFolderList(input)))
  handle(IPC.libraryFile, (_, input) => {
    const { items, folder } = parseFiling(input)
    library.file(items, folder)
  })
  handle(IPC.libraryPicture, (_, input) => {
    const { item, picture, at } = parsePicture(input)
    library.setPicture(item, picture, at)
  })
  handle(IPC.libraryVersions, (_, input) => reply(() => library.versions(parseRef(input))))
  handle(IPC.libraryVersion, (_, input) => reply(() => library.version(parseVersion(input))))
  handle(IPC.libraryKeep, (_, input) => reply(() => {
    const { item, label } = parseKeep(input)
    return library.keepVersion(item, label)
  }))
  handle(IPC.libraryRemoveVersion, (_, input) => reply(() => nothing(library.removeVersion(parseVersion(input)))))
  handle(IPC.libraryRestore, (_, input) => reply(() => library.restore(parseRef(input))))
  handle(IPC.libraryPurge, (_, input) => reply(() => nothing(desk.purge(parseRefs(input)))))
  handle(IPC.libraryWipe, (_, input) => reply(() => desk.wipe(parseWipe(input))))
  handle(IPC.librarySearch, (_, input) => library.search(parseQuery(input)))
  handle(IPC.libraryOverview, () => library.overview())
  handle(IPC.libraryExport, (_, input) => reply(() => desk.export(parseWhat(input))))
  handle(IPC.libraryReveal, () => desk.reveal())
  handle(IPC.backupMake, () => reply(() => nothing(desk.backUp())))
  handle(IPC.backupRestore, (_, input) => reply(() => nothing(desk.goBackTo(parseBackupName(input)))))
  handle(IPC.backupRemove, (_, input) => reply(() => nothing(library.backups.remove(parseBackupName(input)))))
  handle(IPC.backupSave, () => reply(() => desk.saveBackup()))
  handle(IPC.backupOpen, (_, input) => reply(() => desk.openBackup(parseSecret(input))))
}
