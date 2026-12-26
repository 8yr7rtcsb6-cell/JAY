import { chmod, copyFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { backup, type DatabaseSync } from 'node:sqlite'
import type { Backup, BackupKind, ItemRef } from '@shared/library'
import { isRecord } from '../services/guards'
import { DamagedError, LibraryError, openDatabase, together } from './database'
import { OLD_FOLDER } from './oldFiles'
import { oldBackups } from './versions'

const DAY_MS = 24 * 60 * 60 * 1000
/** Copies nobody asked for, kept for a while in case something went wrong. */
const ASIDE_DAYS = 30
const NAME = /^(\d{13})-(auto|manual|before|damaged)\.db$/

export interface Backups {
  list: () => Promise<Backup[]>
  make: (db: DatabaseSync, kind: BackupKind) => Promise<void>
  copy: (db: DatabaseSync, target: string) => Promise<void>
  /** Copies a file from anywhere and makes sure it is a sound JAY database. */
  bring: (source: string, target: string) => Promise<void>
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
  tend: (db: () => Promise<void>) => Promise<void>
}

export async function createBackups(library: string, now: () => number): Promise<Backups> {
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
      const copied = openDatabase(draft, { single: true })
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

  const bring: Backups['bring'] = async (source, target) => {
    await copyFile(source, target)
    await chmod(target, 0o600)
    try {
      const db = openDatabase(target, { single: true })
      const sound = Object.values(db.prepare('PRAGMA integrity_check(1)').get() ?? {})[0] === 'ok'
      const isLibrary = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('items', 'versions', 'marks')").get()?.['n'] === 3
      db.close()
      if (!sound || !isLibrary) throw new DamagedError('The backup is damaged')
    } catch (error) {
      await rm(target, { force: true })
      if (error instanceof DamagedError) throw new LibraryError('This file is damaged or isn’t a JAY backup. Nothing was changed.')
      throw error
    }
  }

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
          openDatabase(pathOf(entry.name), { single: true, readOnly: true }).close()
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
            const text = await readFile(path, 'utf8').catch(() => null)
            if (text === null) continue
            const saved: unknown = JSON.parse(text)
            const gone = new Set(items.filter((item) => item.kind === collection).map(({ id }) => id))
            if (Array.isArray(saved)) await writeFile(path, JSON.stringify(saved.filter((entry) => !isRecord(entry) || !gone.has(String(entry['id'])))))
          }
        } else {
          let db: DatabaseSync
          try {
            db = openDatabase(pathOf(name), { single: true })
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
                db.prepare('DELETE FROM search WHERE rowid = ?').run(n)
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
    async tend(makeOne) {
      const all = await list()
      const newest = all.find(({ kind }) => kind === 'auto')
      if (!newest || now() - newest.at > 0.8 * DAY_MS || newest.at > now()) await makeOne()
      const automatic = (await list()).filter(({ kind }) => kind === 'auto')
      const aside = all.filter(({ kind, at }) => ['before', 'damaged', 'old'].includes(kind) && now() - at > ASIDE_DAYS * DAY_MS)
      for (const name of [...oldBackups(automatic, now()), ...aside.map((entry) => entry.name)]) await remove(name)
    }
  }
}
