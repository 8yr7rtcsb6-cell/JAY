import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog, shell, type BrowserWindow } from 'electron'
import { KIND_NAMES, type BackupOpened, type ExportWhat, type ItemRef } from '@shared/library'
import type { CollectionName } from '@shared/types'
import type { AssetStore } from '../assets/store'
import type { StepStore } from '../engineering/steps'
import { exportFrom } from './exporting'
import type { EventType } from '@shared/security'
import { LockedError, type Portable } from './portable'
import type { LibraryStore } from './store'

const HOUR_MS = 60 * 60 * 1000

/** Everything about the library that needs a dialog, other files or the window. */
export interface Desk {
  library: LibraryStore
  inTurn: <T>(run: () => Promise<T>) => Promise<T>
  save: LibraryStore['save']
  purge: (items: ItemRef[]) => Promise<void>
  wipe: (what: CollectionName | 'all') => Promise<boolean>
  export: (what: ExportWhat) => Promise<boolean>
  backUp: () => Promise<void>
  goBackTo: (name: string) => Promise<void>
  saveBackup: () => Promise<boolean>
  /** `locked` when it needs the password or recovery code of the account it is from. Then it is called again with that. */
  openBackup: (secret?: string) => Promise<BackupOpened>
  reveal: () => void
  /** Makes automatic backups and clears what is due, now and every hour. */
  tend: () => void
  close: () => Promise<void>
  /** For the end of the program, when there is no time to wait. */
  closeNow: () => void
}

interface Dependencies {
  library: LibraryStore
  portable: Portable
  assets: AssetStore
  steps: StepStore
  folder: string
  getWindow: () => BrowserWindow | null
  stopEverything: () => void
  /** The library here is about to be another one, and the cloud must not undo that. */
  leaveCloud: () => Promise<void>
  isInCloud: () => Promise<boolean>
  /** For the security log. */
  note: (type: EventType, detail?: string) => void
}

const safeName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 80) || 'JAY'

export function createDesk({ library, portable, assets, steps, folder, getWindow, stopEverything, leaveCloud, isInCloud, note }: Dependencies): Desk {
  /** One at a time: a backup must not run while the file under it is exchanged. */
  let queue: Promise<unknown> = Promise.resolve()
  let timer: NodeJS.Timeout | undefined
  let first: NodeJS.Timeout | undefined
  let lockedBackup: string | null = null
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run)
    queue = next.catch(() => undefined)
    return next
  }
  const clearFiles = async (refs: string[]): Promise<void> => {
    for (const ref of refs) await steps.remove(ref)
    await assets.sweep()
  }
  /** The window loads everything again. What it still wanted to save belongs to the library from before. */
  const startAfresh = (): void => void setImmediate(() => getWindow()?.webContents.reload())

  const saveTo = async (title: string, name: string, extension: string, kind: string): Promise<string | null> => {
    const window = getWindow()
    if (!window) return null
    const { canceled, filePath } = await dialog.showSaveDialog(window, { title, defaultPath: `${safeName(name)}.${extension}`, filters: [{ name: kind, extensions: [extension] }] })
    return canceled || !filePath ? null : filePath
  }

  return {
    library,
    inTurn,
    // Forgetting also goes through the backups.
    save: (change) => (change.name === 'memories' && change.remove.length > 0 ? inTurn(() => library.save(change)) : library.save(change)),
    purge: (items) => inTurn(async () => clearFiles(await library.purge(items))),
    async wipe(what) {
      const window = getWindow()
      if (!window) return false
      const { counts, backups, bin } = await library.overview()
      const kinds = Object.keys(counts) as CollectionName[]
      const binned = (kind: CollectionName): number => bin.filter((entry) => entry.kind === kind).length
      const cloud = !(await isInCloud()) ? '' : what === 'all' ? '\n\nYou will be signed out of your cloud copy. What is in it stays until you delete it in Settings.' : '\n\nThey also leave your cloud copy the next time it syncs, and with it your other computers.'
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        title: 'JAY',
        message: what === 'all' ? 'Delete everything JAY has stored?' : `Delete all ${KIND_NAMES[what].many}?`,
        detail:
          what === 'all'
            ? `${kinds.map((kind) => `${KIND_NAMES[kind].many}: ${counts[kind] + binned(kind)}`).join('\n')}\n\nAll older versions and ${backups.length === 1 ? 'the backup' : `all ${backups.length} backups`} go too.\n\nYour models in Assets, files in Forge, skills, settings and API keys stay. So do copies you saved elsewhere.${cloud}\n\nThis can’t be undone.`
            : `${counts[what] + binned(what)} will be gone, also from the bin and from every backup.\n\nCopies you saved elsewhere stay.${cloud}\n\nThis can’t be undone.`,
        buttons: ['Cancel', 'Delete for good'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      if (response !== 1) return false
      stopEverything()
      if (what === 'all') await leaveCloud()
      await inTurn(async () => clearFiles(await library.wipe(what)))
      note('data-deleted', what)
      startAfresh()
      return true
    },
    async export(what) {
      const { name, extension, text } = exportFrom(library, what, new Date())
      const file = await saveTo('Export', name, extension, extension === 'md' ? 'Text (Markdown)' : 'JSON')
      if (file) {
        await writeFile(file, text, { mode: 0o600 })
        note('exported', typeof what === 'string' ? what : what.kind)
      }
      return file !== null
    },
    backUp: () => inTurn(() => library.backUp('manual')),
    async goBackTo(name) {
      stopEverything()
      await leaveCloud()
      await inTurn(() => library.replaceWith(library.backups.path(name)))
      startAfresh()
    },
    async saveBackup() {
      const file = await saveTo('Save a full backup', `JAY backup ${new Date().toISOString().slice(0, 10)}`, 'jaybackup', 'JAY backup')
      if (file) {
        await inTurn(() => portable.write(file))
        note('backup-saved')
      }
      return file !== null
    },
    async openBackup(secret) {
      let file = secret === undefined ? null : lockedBackup
      if (!file) {
        const window = getWindow()
        if (!window) return 'cancelled'
        const { canceled, filePaths } = await dialog.showOpenDialog(window, { title: 'Open a backup', properties: ['openFile'], filters: [{ name: 'JAY backup', extensions: ['jaybackup', 'db'] }] })
        file = canceled ? null : (filePaths[0] ?? null)
        if (!file) return 'cancelled'
      }
      const path = file
      try {
        await portable.check(path, secret)
      } catch (error) {
        if (!(error instanceof LockedError) || secret !== undefined) throw error
        lockedBackup = path
        return 'locked'
      }
      lockedBackup = null
      stopEverything()
      await leaveCloud()
      await inTurn(() => portable.read(path, secret))
      startAfresh()
      return 'done'
    },
    reveal: () => shell.showItemInFolder(join(folder, 'jay.db')),
    tend() {
      const work = (): void => {
        inTurn(async () => {
          await library.backups.tend(() => library.backUp('auto'))
          await clearFiles(await library.expire())
        }).catch((error: unknown) => console.error('[jay] The automatic backup failed', error))
      }
      // Lets the window open first.
      first = setTimeout(work, 5000)
      timer = setInterval(work, HOUR_MS)
    },
    async close() {
      clearTimeout(first)
      clearInterval(timer)
      // A backup that is running finishes first.
      await queue
      library.close()
    },
    closeNow: () => library.close()
  }
}
