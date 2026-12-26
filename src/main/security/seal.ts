import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

/** The start of every sealed file, so an open one is never mistaken for it. */
const MARK = Buffer.from('JAY1')
const NONCE = 12
const TAG = 16
const TEXT = 'jay1:'
export const KEY_BYTES = 32

/** Wrong key, changed content, or content that belongs somewhere else. */
export class SealError extends Error {
  override readonly name = 'SealError'
}

/**
 * AES-256-GCM. Each call takes a new random nonce. `place` says what the content is, such as a file's
 * path. It isn't stored, but opening needs the same one, so sealed content can't be swapped around.
 */
export interface Seal {
  close: (content: Uint8Array, place: string) => Buffer
  open: (sealed: Uint8Array, place: string) => Buffer
  closeText: (text: string, place: string) => string
  openText: (sealed: string, place: string) => string
  /** The same for the same text, and useless to whoever doesn't have the key. */
  print: (text: string) => string
  /** Wipes the key. Nothing can be opened afterwards. */
  forget: () => void
}

export const isSealed = (content: Uint8Array): boolean => Buffer.from(content.buffer, content.byteOffset, Math.min(content.length, MARK.length)).equals(MARK)

const derive = (key: Uint8Array, purpose: string): Buffer => Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `jay/${purpose}`, KEY_BYTES))

export function createSeal(key: Uint8Array): Seal {
  if (key.length !== KEY_BYTES) throw new SealError('A key has 32 bytes')
  // One key per job, so no key is ever used in two ways.
  const encrypt = derive(key, 'encrypt')
  const compare = derive(key, 'compare')
  let forgotten = false
  const check = (): void => {
    if (forgotten) throw new SealError('The key is gone')
  }

  const close: Seal['close'] = (content, place) => {
    check()
    const nonce = randomBytes(NONCE)
    const cipher = createCipheriv('aes-256-gcm', encrypt, nonce, { authTagLength: TAG })
    cipher.setAAD(Buffer.from(place, 'utf8'))
    const body = Buffer.concat([cipher.update(content), cipher.final()])
    return Buffer.concat([MARK, nonce, cipher.getAuthTag(), body])
  }
  const open: Seal['open'] = (sealed, place) => {
    check()
    if (!isSealed(sealed) || sealed.length < MARK.length + NONCE + TAG) throw new SealError('This isn’t sealed')
    const at = MARK.length + NONCE
    const decipher = createDecipheriv('aes-256-gcm', encrypt, sealed.subarray(MARK.length, at), { authTagLength: TAG })
    decipher.setAAD(Buffer.from(place, 'utf8'))
    decipher.setAuthTag(sealed.subarray(at, at + TAG))
    try {
      return Buffer.concat([decipher.update(sealed.subarray(at + TAG)), decipher.final()])
    } catch {
      throw new SealError('This was changed, or was sealed with another key')
    }
  }

  return {
    close,
    open,
    closeText: (text, place) => TEXT + close(Buffer.from(text, 'utf8'), place).toString('base64'),
    openText: (sealed, place) => {
      if (!sealed.startsWith(TEXT)) throw new SealError('This isn’t sealed')
      return open(Buffer.from(sealed.slice(TEXT.length), 'base64'), place).toString('utf8')
    },
    print: (text) => {
      check()
      return createHmac('sha256', compare).update(text).digest('hex')
    },
    forget: () => {
      forgotten = true
      encrypt.fill(0)
      compare.fill(0)
    }
  }
}
