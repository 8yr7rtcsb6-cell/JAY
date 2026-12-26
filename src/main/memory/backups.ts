import { chmod, copyFile, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { backup, type DatabaseSync } from 'node:sqlite'
import type { Backup, BackupKind, ItemRef } from '@shared/library'
import type { Safe } from '../security/safe'
import { isSealed, SealError, type Seal } from '../security/seal'
import { isRecord } from '../services/guards'
import { belongsTo, DamagedError, LibraryError, openDatabase, resealDatabase, SEALED, together, versionOf } from './database'
import { OLD_FOLDER } from './oldFiles'
import { oldBackups } from './versions'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** Copies nobody asked for, kept for a while in case something went wrong. */
const ASIDE_DAYS = 30
const NAME = /^(\d{13})-(auto|manual|before|damaged)\.db$/

export interface Backups {
  list: () => Promise<Backup[]>
  make: (db: DatabaseSync, kind: BackupKind) => Promise<void>
  copy: (db: DatabaseSync, target: string) => Promise<void>
  /** Copies a file from anywhere and makes sure it is a sound JAY database. `own` is the key it was made with, when that isn't this account's. */
  bring: (source: string, target: string, own?: Seal) => Promise<void>
  copyOut: (name: string, target: string) => Promise<void>
  path: (name: string) => string
  newestSound: () => Promise<Backup | null>
  /** Moves the damaged database out of the way. Returns where it is now. */
  setAside: (file: string) => Promise<string>
  /** Takes items out of every copy. */
  scrub: (items: ItemRef[]) => Promise<void>
  remove: (name: string) => Promise<void>
  removeAll: () => Promise<void>
  /** Makes the automatic backup when it is due, and lets go of old ones. */
  tend: (makeOne: () => Promise<void>, changed: boolean) => Promise<boolean>
}

export async function createBackups(library: string, safe: Safe, now: () => number): Promise<Backups> {
  const { seal } = safe
  const folder = join(library, 'backups')
  const oldFolder = join(library, OLD_FOLDER)
  await mkdir(folder, { recursive: true, mode: 0o700 })

  const pathOf = (name: string): string => {
    if (name === OLD_FOLDER) return oldFolder
    if (!NAME.test(name) || basename(name) !== name) throw new LibraryError('This backup isn’t there any more.')
    return join(folder, name)
  }
  const list = async (): Promise<Backup[]> => {
    const found: Backup[] = []
    for (const name of await readdir(folder)) {
      const [, at, kind] = NAME.exec(name) ?? []
      const info = at ? await stat(join(folder, name)).catch(() => null) : null
      if (info && kind) found.push({ name, kind: kind as BackupKind, at: Number(at), bytes: info.size })
    }
    const old = await readdir(oldFolder).catch(() => [])
    if (old.length > 0) {
      const files = await Promise.all(old.map((name) => stat(join(oldFolder, name))))
      found.push({ name: OLD_FOLDER, kind: 'old', at: (await stat(oldFolder)).mtimeMs, bytes: files.reduce((sum, { size }) => sum + size, 0) })
    }
    return found.sort((a, b) => b.at - a.at)
  }
  const flush = async (file: string): Promise<void> => {
    const handle = await open(file, 'r+')
    await handle.sync().finally(() => handle.close())
  }
  const remove = async (name: string): Promise<void> => {
    const path = pathOf(name)
    for (const end of ['', '-wal', '-shm', '-journal']) await rm(`${path}${end}`, { recursive: true, force: true })
  }

  const copy: Backups['copy'] = async (db, target) => {
    const draft = `${target}.part`
    await rm(draft, { force: true })
    try {
      await backup(db, draft)
      await chmod(draft, 0o600)
      // Opening it is the test: a backup that can't be read is none.
      const copied = openDatabase(draft, seal, { single: true })
      try {
        copied.exec("UPDATE marks SET value = 'no' WHERE name = 'open'")
        if (Object.values(copied.prepare('PRAGMA integrity_check(1)').get() ?? {})[0] !== 'ok') throw new DamagedError('The backup failed its check')
      } finally {
        copied.close()
      }
      await flush(draft)
      await rename(draft, target)
    } catch (error) {
      await rm(draft, { force: true })
      throw error
    }
  }

  const make: Backups['make'] = async (db, kind) => {
    let at = now()
    while (await stat(join(folder, `${at}-${kind}.db`)).catch(() => null)) at++
    await copy(db, join(folder, `${at}-${kind}.db`))
  }

  const bring: Backups['bring'] = async (source, target, own) => {
    await copyFile(source, target)
    await chmod(target, 0o600)
    try {
      const db = openDatabase(target, seal, { single: true })
      if (own) resealDatabase(db, own, seal)
      const sound = Object.values(db.prepare('PRAGMA integrity_check(1)').get() ?? {})[0] === 'ok'
      const isLibrary = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('items', 'versions', 'marks')").get()?.['n'] === 3
      const isOurs = isLibrary && belongsTo(db, seal)
      db.close()
      if (!sound || !isLibrary) throw new DamagedError('The backup is damaged')
      if (!isOurs) throw new LibraryError('This file belongs to another account. Open a full backup from that account instead.')
    } catch (error) {
      await rm(target, { force: true })
      if (error instanceof DamagedError || error instanceof SealError) throw new LibraryError('This file is damaged or isn’t a JAY backup. Nothing was changed.')
      throw error
    }
  }

  /** Backups from before there were accounts are readable. Looks at the first bytes only, so it costs nothing later. */
  const sealOld = async (): Promise<void> => {
    for (const { name, kind } of await list()) {
      if (kind === 'old') continue
      const path = pathOf(name)
      if (kind !== 'damaged') {
        if ((await versionOf(path)) >= SEALED) continue
        try {
          openDatabase(path, seal, { single: true }).close()
          continue
        } catch (error) {
          if (!(error instanceof DamagedError || error instanceof LibraryError)) throw error
        }
      }
      // Its rows can't be sealed one by one, so the whole file is, with its journal.
      for (const end of ['', '-wal', '-shm', '-journal']) {
        const content = await readFile(`${path}${end}`).catch(() => null)
        if (!content || isSealed(content)) continue
        const lands = kind === 'damaged' ? path : path.replace(`-${kind}.db`, '-damaged.db')
        await safe.write(`${path}${end}.part`, content, { lands: `${lands}${end}` })
        await flush(`${path}${end}.part`)
        await rename(`${path}${end}.part`, `${lands}${end}`)
        if (lands !== path) await rm(`${path}${end}`, { force: true })
      }
    }
  }
  await sealOld()

  return {
    list,
    make,
    copy,
    bring,
    remove,
    path: pathOf,
    copyOut: (name, target) => bring(pathOf(name), target),
    async newestSound() {
      for (const entry of await list()) {
        if (entry.kind === 'damaged' || entry.kind === 'old') continue
        try {
          openDatabase(pathOf(entry.name), seal, { single: true, readOnly: true }).close()
          return entry
        } catch {
          console.warn(`[jay] The backup ${entry.name} can’t be read, trying an older one`)
        }
      }
      return null
    },
    async setAside(file) {
      const aside = join(folder, `${now()}-damaged.db`)
      await rename(file, aside)
      // The journal may hold the latest changes, so it stays next to its file.
      for (const end of ['-wal', '-shm']) await rename(`${file}${end}`, `${aside}${end}`).catch(() => undefined)
      return aside
    },
    async scrub(items) {
      for (const { name, kind } of await list()) {
        // Nothing can be taken out of a broken file, so all of it goes.
        if (kind === 'damaged') await remove(name)
        else if (kind === 'old') {
          for (const file of await readdir(oldFolder)) if (file.endsWith('.damaged')) await rm(join(oldFolder, file), { force: true })
          for (const collection of new Set(items.map((item) => item.kind))) {
            const path = join(oldFolder, `${collection}.json`)
            const saved = await safe.json(path).read()
            if (saved === null) continue
            const gone = new Set(items.filter((item) => item.kind === collection).map(({ id }) => id))
            if (Array.isArray(saved)) await safe.json(path).write(saved.filter((entry) => !isRecord(entry) || !gone.has(String(entry['id']))))
          }
        } else {
          let db: DatabaseSync
          try {
            db = openDatabase(pathOf(name), seal, { single: true })
          } catch (error) {
            if (!(error instanceof DamagedError)) throw error
            await remove(name)
            continue
          }
          try {
            together(db, () => {
              for (const item of items) {
                const n = db.prepare('SELECT n FROM items WHERE kind = ? AND id = ?').get(item.kind, item.id)?.['n']
                if (n === undefined || n === null) continue
                db.prepare('DELETE FROM items WHERE n = ?').run(n)
              }
            })
          } finally {
            db.close()
          }
        }
      }
    },
    async removeAll() {
      await rm(folder, { recursive: true, force: true })
      await rm(oldFolder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true, mode: 0o700 })
    },
    async tend(makeOne, changed) {
      const all = await list()
      const newest = all.find(({ kind }) => kind === 'auto')
      // Every hour while something changes, so a damaged disk costs an hour and not a day. One per day is kept.
      const due = !newest || newest.at > now() || now() - newest.at > (changed ? 0.8 * HOUR_MS : 0.8 * DAY_MS)
      if (due) await makeOne()
      const automatic = (await list()).filter(({ kind }) => kind === 'auto')
      const aside = all.filter(({ kind, at }) => ['before', 'damaged', 'old'].includes(kind) && now() - at > ASIDE_DAYS * DAY_MS)
      for (const name of [...oldBackups(automatic, now()), ...aside.map((entry) => entry.name)]) await remove(name)
      return due
    }
  }
}
