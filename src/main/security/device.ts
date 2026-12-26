import type { Cipher } from '../cloud/vault'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'
import { newKey } from './keys'
import { createSeal, KEY_BYTES, type Seal } from './seal'

/**
 * The computer's own key. It seals email addresses and the security log, and stamps roles, so they
 * can't be edited in a text editor. It opens nobody's work: that takes a password.
 */
export interface Device {
  seal: Seal
  /** False when there is no credential store, and the key is in a file only this user may read. */
  inSystem: boolean
  /** There was a key, and it can't be opened any more. */
  lost: boolean
}

/** `retry` asks the user when the credential store doesn't give the key back. It may only be locked, and a new key can't be undone. */
export async function openDevice(file: JsonFile, cipher: Cipher, isNew: boolean, retry: () => Promise<boolean> = async () => false): Promise<Device> {
  const saved = await file.read()
  const read = async (): Promise<Buffer | null> => {
    if (!isRecord(saved) || typeof saved['key'] !== 'string') return null
    try {
      const key = Buffer.from(saved['in'] === 'system' ? await cipher.open(Buffer.from(saved['key'], 'base64')) : saved['key'], 'base64')
      return key.length === KEY_BYTES ? key : null
    } catch {
      return null
    }
  }
  let known = await read()
  while (!known && isRecord(saved) && saved['in'] === 'system' && (await retry())) known = await read()
  const inSystem = await cipher.isSecure()
  const key = known ?? newKey()
  // Also moves it into the credential store once there is one.
  if (!known || (inSystem && isRecord(saved) && saved['in'] !== 'system')) {
    const text = key.toString('base64')
    await file.write(inSystem ? { in: 'system', key: (await cipher.seal(text)).toString('base64') } : { in: 'file', key: text })
  }
  const seal = createSeal(key)
  key.fill(0)
  return { seal, inSystem, lost: !known && !isNew }
}
