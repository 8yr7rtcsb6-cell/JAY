import { createHash } from 'node:crypto'
import { copyFile, rename, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import type { AssetStore } from '../assets/store'
import { parseAsset } from '../assets/parse'
import type { StepStore } from '../engineering/steps'
import { LibraryError } from './database'
import type { LibraryStore } from './store'

/**
 * A full backup is one file for another disk or computer: the database, with the 3D models and STEP
 * files it needs in an extra table. API keys, settings and machines are never in it.
 */
export interface Portable {
  write: (target: string) => Promise<void>
  read: (source: string) => Promise<void>
}

interface Dependencies {
  library: LibraryStore
  assets: AssetStore
  steps: StepStore
  /** A place for files that are still being checked. */
  temporary: () => string
}

const ID = /^[0-9a-f-]{36}$/
const STEP_FILE = /^(?:original\.step|index\.json|body-\d{1,5}\.brep)$/
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export function createPortable({ library, assets, steps, temporary }: Dependencies): Portable {
  return {
    async write(target) {
      const draft = `${target}.part`
      await library.copyTo(draft)
      try {
        const db = new DatabaseSync(draft)
        try {
          db.exec('PRAGMA journal_mode = OFF; CREATE TABLE files (owner TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (owner, name)) STRICT; CREATE TABLE models (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT')
          const add = db.prepare('INSERT INTO files VALUES (?, ?, ?, ?)')
          for (const asset of assets.list().assets) {
            for (const { path, bytes } of await assets.read(asset.id)) add.run(asset.id, path, hashOf(bytes), bytes)
            db.prepare('INSERT INTO models VALUES (?, ?)').run(asset.id, JSON.stringify(asset))
            await breathe()
          }
          const refs = db.prepare("SELECT refs FROM items WHERE kind = 'designs' UNION SELECT versions.refs FROM versions JOIN items ON items.n = versions.item WHERE items.kind = 'designs'").all()
          for (const source of new Set(refs.flatMap(({ refs: list }) => String(list).split('\n')))) {
            if (!ID.test(source)) continue
            for (const { name, bytes } of await steps.files(source)) add.run(source, name, hashOf(bytes), bytes)
            await breathe()
          }
        } finally {
          db.close()
        }
        await rename(draft, target)
      } catch (error) {
        await rm(draft, { force: true })
        throw error
      }
    },

    async read(source) {
      const draft = temporary()
      await copyFile(source, draft)
      try {
        // Checks the whole file, and that it is from JAY.
        await library.backups.bring(draft, `${draft}.checked`)
        const db = new DatabaseSync(`${draft}.checked`)
        try {
          const isFull = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('files', 'models')").get()?.['n'] === 2
          const filesOf = (owner: string): { name: string; bytes: Uint8Array }[] =>
            db.prepare('SELECT name, sha256, data FROM files WHERE owner = ?').all(owner).map((row) => {
              const [name, bytes] = [row['name'], row['data']]
              if (typeof name !== 'string' || !(bytes instanceof Uint8Array) || hashOf(bytes) !== row['sha256']) throw new LibraryError('A file in this backup is damaged. Your library is as it was.')
              return { name, bytes }
            })
          if (isFull) {
            for (const row of db.prepare('SELECT data FROM models').all()) {
              // The same check as for JAY's own list: it refuses names that leave the folder.
              const asset = parseAsset(JSON.parse(String(row['data'])))
              if (!asset) throw new LibraryError('This backup has a model JAY can’t read. Your library is as it was.')
              await assets.adopt(asset, filesOf(asset.id).map(({ name, bytes }) => ({ path: name, bytes: new Uint8Array(bytes) })))
              await breathe()
            }
            const models = new Set(db.prepare('SELECT id FROM models').all().map(({ id }) => String(id)))
            for (const { owner } of db.prepare('SELECT DISTINCT owner FROM files').all()) {
              const id = String(owner)
              if (models.has(id)) continue
              const files = filesOf(id)
              if (!ID.test(id) || !files.every(({ name }) => STEP_FILE.test(name))) throw new LibraryError('This backup has a file JAY doesn’t know. Your library is as it was.')
              await steps.adopt(id, files)
            }
            // The files are in their folders now, so the database gets small again.
            db.exec('DROP TABLE files; DROP TABLE models; VACUUM')
          }
        } finally {
          db.close()
        }
        await library.replaceWith(`${draft}.checked`)
      } finally {
        await rm(draft, { force: true })
        await rm(`${draft}.checked`, { force: true })
      }
    }
  }
}
