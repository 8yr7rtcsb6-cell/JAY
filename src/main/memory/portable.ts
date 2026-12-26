import { createHash } from 'node:crypto'
import { copyFile, rename, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import type { AssetStore } from '../assets/store'
import { parseAsset } from '../assets/parse'
import { SKILL_FILE, type SkillStore } from '../skills/store'
import type { StepStore } from '../engineering/steps'
import type { Keys, Locks } from '../security/keys'
import { createSeal, SealError, type Seal } from '../security/seal'
import { isRecord } from '../services/guards'
import { EXTRA_TABLES, LibraryError } from './database'
import type { LibraryStore } from './store'

/**
 * A full backup is one file for another disk or computer: the database, with the 3D models and STEP
 * files it needs in an extra table. Everything in it is sealed with the account's key, and the key is
 * in it too, locked by the password and the recovery code of the time. API keys, settings and
 * machines are never in it.
 */
export interface Portable {
  write: (target: string) => Promise<void>
  /** Fails like `read` when the backup is locked, and changes nothing. */
  check: (source: string, secret?: string) => Promise<void>
  /** `secret` is that password or code. Without the right one it throws a `LockedError`. */
  read: (source: string, secret?: string) => Promise<void>
}

/** The backup is from another account, or from before the account was made anew. */
export class LockedError extends LibraryError {}

interface Dependencies {
  library: LibraryStore
  assets: AssetStore
  steps: StepStore
  /** Come back switched off, until the user approves them again. */
  skills?: Pick<SkillStore, 'skills' | 'files' | 'adopt'>
  /** A place for files that are still being checked. */
  temporary: () => string
  seal: Seal
  keys: Keys
  account: { id: string; locks: () => Locks }
}

const ID = /^[0-9a-f-]{36}$/
const STEP_FILE = /^(?:original\.step|index\.json|body-\d{1,5}\.brep)$/
const PROOF = 'JAY backup'
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface BackupKey {
  account: string
  /** Opens only with the right key. */
  proof: string
  locks: Locks
}
/** The most work a backup may ask for, so a made-up file can't fill the memory. */
const MOST = { memory: 262_144, rounds: 10 }

function parseKey(value: unknown): BackupKey | null {
  if (!isRecord(value) || !isRecord(value['locks'])) return null
  const { password, recovery } = value['locks']
  if (typeof value['account'] !== 'string' || typeof value['proof'] !== 'string' || !isRecord(password) || !isRecord(recovery)) return null
  const { memory, rounds } = password
  if (![password['salt'], password['key'], recovery['salt'], recovery['key']].every((text) => typeof text === 'string')) return null
  if (typeof memory !== 'number' || typeof rounds !== 'number' || !(memory >= 8 && memory <= MOST.memory && rounds >= 1 && rounds <= MOST.rounds)) return null
  return value as unknown as BackupKey
}

export function createPortable({ library, assets, steps, skills, temporary, seal, keys, account }: Dependencies): Portable {
  const proves = (own: Seal, { proof }: BackupKey): boolean => {
    try {
      return own.openText(proof, PROOF) === PROOF
    } catch (error) {
      if (error instanceof SealError) return false
      throw error
    }
  }
  /** The key of the backup. Null when it is this account's own, or when nothing is sealed yet. */
  const keyOf = async (source: string, secret: string | undefined): Promise<Seal | null> => {
    let saved: unknown = null
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      const text = db.prepare('SELECT data FROM key').get()?.['data']
      saved = typeof text === 'string' ? (JSON.parse(text) as unknown) : null
    } catch {
      // From before there were accounts, or no backup at all. The check that follows can tell.
      return null
    } finally {
      db.close()
    }
    const key = parseKey(saved)
    if (!key) throw new LibraryError('This file is damaged or isn’t a JAY backup. Nothing was changed.')
    if (proves(seal, key)) return null
    if (!secret) throw new LockedError('This backup is from another account.')
    const opened = keys.openWithCode(key.locks.recovery, key.account, secret) ?? (await keys.openWithPassword(key.locks.password, key.account, secret))
    if (!opened) throw new LockedError('That doesn’t open this backup. Use the password or recovery code its account had when the backup was made.')
    return createSeal(opened)
  }

  return {
    async write(target) {
      const draft = `${target}.part`
      await library.copyTo(draft)
      try {
        const db = new DatabaseSync(draft)
        try {
          db.exec(`PRAGMA journal_mode = OFF; ${EXTRA_TABLES.join('; ')}`)
          db.prepare('INSERT INTO key VALUES (?)').run(JSON.stringify({ account: account.id, proof: seal.closeText(PROOF, PROOF), locks: account.locks() } satisfies BackupKey))
          const insert = db.prepare('INSERT INTO files VALUES (?, ?, ?, ?)')
          const add = (owner: string, name: string, bytes: Uint8Array): void => {
            const sealed = seal.close(bytes, `backup/${owner}/${name}`)
            insert.run(owner, name, hashOf(sealed), sealed)
          }
          for (const asset of assets.list().assets) {
            for (const { path, bytes } of await assets.read(asset.id)) add(asset.id, path, bytes)
            db.prepare('INSERT INTO models VALUES (?, ?)').run(asset.id, seal.closeText(JSON.stringify(asset), `backup/${asset.id}`))
            await breathe()
          }
          const refs = db.prepare("SELECT refs FROM items WHERE kind = 'designs' UNION SELECT versions.refs FROM versions JOIN items ON items.n = versions.item WHERE items.kind = 'designs'").all()
          for (const source of new Set(refs.flatMap(({ refs: list }) => String(list).split('\n')))) {
            if (!ID.test(source)) continue
            for (const { name, bytes } of await steps.files(source)) add(source, name, bytes)
            await breathe()
          }
          for (const { id } of skills?.skills() ?? []) {
            for (const { name, bytes } of (await skills?.files(id)) ?? []) add(id, name, bytes)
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

    check: async (source, secret) => (await keyOf(source, secret))?.forget(),

    async read(source, secret) {
      const draft = temporary()
      await copyFile(source, draft)
      let foreign: Seal | null = null
      try {
        const isSealed = hasKey(draft)
        foreign = await keyOf(draft, secret)
        const from = foreign ?? seal
        // Checks the whole file, and that it is from JAY.
        await library.backups.bring(draft, `${draft}.checked`, foreign ?? undefined)
        const db = new DatabaseSync(`${draft}.checked`)
        try {
          const isFull = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('files', 'models')").get()?.['n'] === 2
          const filesOf = (owner: string): { name: string; bytes: Uint8Array }[] =>
            db.prepare('SELECT name, sha256, data FROM files WHERE owner = ?').all(owner).map((row) => {
              const [name, bytes] = [row['name'], row['data']]
              if (typeof name !== 'string' || !(bytes instanceof Uint8Array) || hashOf(bytes) !== row['sha256']) throw new LibraryError('A file in this backup is damaged. Your library is as it was.')
              return { name, bytes: isSealed ? from.open(bytes, `backup/${owner}/${name}`) : bytes }
            })
          if (isFull) {
            for (const row of db.prepare('SELECT id, data FROM models').all()) {
              // The same check as for JAY's own list: it refuses names that leave the folder.
              const asset = parseAsset(JSON.parse(isSealed ? from.openText(String(row['data']), `backup/${String(row['id'])}`) : String(row['data'])))
              if (!asset) throw new LibraryError('This backup has a model JAY can’t read. Your library is as it was.')
              await assets.adopt(asset, filesOf(asset.id).map(({ name, bytes }) => ({ path: name, bytes: new Uint8Array(bytes) })))
              await breathe()
            }
            const models = new Set(db.prepare('SELECT id FROM models').all().map(({ id }) => String(id)))
            for (const { owner } of db.prepare('SELECT DISTINCT owner FROM files').all()) {
              const id = String(owner)
              if (models.has(id)) continue
              const files = filesOf(id)
              if (skills && ID.test(id) && files.some(({ name }) => name === 'skill.json') && files.every(({ name }) => SKILL_FILE.test(name))) {
                await skills.adopt(id, files).catch(() => {
                  throw new LibraryError('This backup has a skill JAY can’t read. Your library is as it was.')
                })
                continue
              }
              if (!ID.test(id) || !files.every(({ name }) => STEP_FILE.test(name))) throw new LibraryError('This backup has a file JAY doesn’t know. Your library is as it was.')
              await steps.adopt(id, files)
            }
            // The files are in their folders now, so the database gets small again.
            db.exec('DROP TABLE files; DROP TABLE models; DROP TABLE IF EXISTS key; VACUUM')
          }
        } finally {
          db.close()
        }
        await library.replaceWith(`${draft}.checked`)
      } catch (error) {
        if (error instanceof SealError) throw new LibraryError('This backup was changed or damaged. Your library is as it was.')
        throw error
      } finally {
        foreign?.forget()
        await rm(draft, { force: true })
        await rm(`${draft}.checked`, { force: true })
      }
    }
  }
}

function hasKey(file: string): boolean {
  try {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'key'").get() !== undefined
    } finally {
      db.close()
    }
  } catch {
    // Not a database. The check that follows says so in words.
    return false
  }
}
