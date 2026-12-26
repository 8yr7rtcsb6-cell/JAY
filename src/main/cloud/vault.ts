import type { Seal } from '../security/seal'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'

/** The operating system's credential store. */
export interface Cipher {
  isSecure: () => Promise<boolean>
  seal: (text: string) => Promise<Buffer>
  open: (sealed: Buffer) => Promise<string>
}

export interface Vault {
  has: (id: string) => boolean
  /** Null when there is no key. Fails when the system won't unlock it. */
  get: (id: string) => Promise<string | null>
  set: (id: string, secret: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** Written on a computer without a credential store. Text from the system's store never has a colon. */
const OWN = 'own:'

/**
 * Keeps API keys and sign-ins. Each is sealed with the account's key, and that again by the operating
 * system where it can. The file around them is sealed too, so not even their names can be read.
 */
export async function createVault(file: JsonFile, cipher: Cipher, seal: Seal): Promise<Vault> {
  const kept = new Map<string, string>()
  const saved = await file.read()
  if (isRecord(saved)) {
    for (const [id, value] of Object.entries(saved)) {
      if (typeof value === 'string') kept.set(id, value)
    }
  }
  const save = (): Promise<void> => file.write(Object.fromEntries(kept))
  const place = (id: string): string => `credential/${id}`

  return {
    has: (id) => kept.has(id),
    async get(id) {
      const value = kept.get(id)
      if (value === undefined) return null
      const inner = value.startsWith(OWN) ? value.slice(OWN.length) : await cipher.open(Buffer.from(value, 'base64'))
      // From before there were accounts, only the operating system sealed it.
      return inner.startsWith('jay1:') ? seal.openText(inner, place(id)) : inner
    },
    async set(id, secret) {
      const inner = seal.closeText(secret, place(id))
      kept.set(id, (await cipher.isSecure()) ? (await cipher.seal(inner)).toString('base64') : `${OWN}${inner}`)
      await save()
    },
    async remove(id) {
      if (kept.delete(id)) await save()
    }
  }
}
