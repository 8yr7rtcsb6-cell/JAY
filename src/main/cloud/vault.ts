import { isRecord } from '../services/guards'
import { createJsonFile } from '../services/jsonFile'

/** The operating system's credential store. */
export interface Cipher {
  isSecure: () => Promise<boolean>
  seal: (text: string) => Promise<Buffer>
  open: (sealed: Buffer) => Promise<string>
}

export interface Vault {
  /** False when keys can only be held in memory until JAY closes. */
  isSecure: () => Promise<boolean>
  has: (id: string) => boolean
  /** Null when there is no key. Fails when the system won't unlock it. */
  get: (id: string) => Promise<string | null>
  set: (id: string, secret: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

/**
 * Keeps API keys. Only text sealed by the operating system is written to disk.
 * Without a secure store nothing is written at all.
 */
export async function createVault(path: string, cipher: Cipher): Promise<Vault> {
  const file = createJsonFile(path, { private: true })
  const sealed = new Map<string, string>()
  const session = new Map<string, string>()

  const saved = await file.read()
  if (isRecord(saved)) {
    for (const [id, value] of Object.entries(saved)) {
      if (typeof value === 'string') sealed.set(id, value)
    }
  }
  const save = (): Promise<void> => file.write(Object.fromEntries(sealed))

  return {
    isSecure: cipher.isSecure,
    has: (id) => session.has(id) || sealed.has(id),
    async get(id) {
      const held = session.get(id)
      if (held !== undefined) return held
      const value = sealed.get(id)
      return value === undefined ? null : cipher.open(Buffer.from(value, 'base64'))
    },
    async set(id, secret) {
      if (await cipher.isSecure()) {
        sealed.set(id, (await cipher.seal(secret)).toString('base64'))
        session.delete(id)
        await save()
        return
      }
      session.set(id, secret)
      if (sealed.delete(id)) await save()
    },
    async remove(id) {
      session.delete(id)
      if (sealed.delete(id)) await save()
    }
  }
}
