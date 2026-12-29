import { hkdfSync, randomBytes } from 'node:crypto'
import { argon2id, argon2Verify } from 'hash-wasm'
import { createSeal, KEY_BYTES, SealError } from './seal'

/** How much work one guess costs. 64 MiB and three rounds take about a quarter of a second. */
export interface Cost {
  memory: number
  rounds: number
}
export const COST: Cost = { memory: 65_536, rounds: 3 }

/** The account's key, sealed once with the password and once with the recovery code. */
export interface Locks {
  password: Cost & { salt: string; key: string }
  recovery: { salt: string; key: string }
}

/** 32 characters without the ones people mix up. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_BYTES = 20

/** 160 random bits, in groups of four. */
export function newRecoveryCode(): string {
  const bits = [...randomBytes(CODE_BYTES)].map((byte) => byte.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{5}/g) ?? []).map((five) => LETTERS.charAt(parseInt(five, 2))).join('').replace(/.{4}(?=.)/g, '$&-')
}
/** Forgives small letters, missing dashes, and O, I and L for the numbers they look like. Null when it can't be one. */
export function readRecoveryCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return code.length === (CODE_BYTES * 8) / 5 && [...code].every((letter) => LETTERS.includes(letter)) ? code : null
}

export interface Keys {
  /** For checking a password later. Its own salt every time, and nothing leads back from it. */
  hash: (password: string) => Promise<string>
  verify: (password: string, hash: string) => Promise<boolean>
  /** Takes as long as a real wrong password, so a missing account can't be told from a wrong password. */
  pretend: (password: string) => Promise<void>
  lockWithPassword: (key: Uint8Array, account: string, password: string) => Promise<Locks['password']>
  lockWithCode: (key: Uint8Array, account: string, code: string) => Locks['recovery']
  /** Null when it is the wrong one. */
  openWithPassword: (lock: Locks['password'], account: string, password: string) => Promise<Buffer | null>
  openWithCode: (lock: Locks['recovery'], account: string, code: string) => Buffer | null
}

export const newKey = (): Buffer => randomBytes(KEY_BYTES)

export function createKeys(cost: Cost = COST): Keys {
  const settings = ({ memory, rounds }: Cost) => ({ parallelism: 1, iterations: rounds, memorySize: memory, hashLength: KEY_BYTES })
  // Different ways of typing the same letters must give the same password.
  const clean = (password: string): string => password.normalize('NFKC')
  const fromPassword = (password: string, salt: Uint8Array, how: Cost): Promise<Uint8Array> => argon2id({ password: clean(password), salt, ...settings(how), outputType: 'binary' })
  const fromCode = (code: string, salt: Uint8Array): Buffer => Buffer.from(hkdfSync('sha256', Buffer.from(code), salt, 'jay/recovery', KEY_BYTES))

  const wrap = (key: Uint8Array, by: Uint8Array, place: string): string => {
    const seal = createSeal(by)
    try {
      return seal.close(key, place).toString('base64')
    } finally {
      seal.forget()
      by.fill(0)
    }
  }
  const unwrap = (key: string, by: Uint8Array, place: string): Buffer | null => {
    const seal = createSeal(by)
    try {
      return seal.open(Buffer.from(key, 'base64'), place)
    } catch (error) {
      if (error instanceof SealError) return null
      throw error
    } finally {
      seal.forget()
      by.fill(0)
    }
  }
  const hash = (password: string): Promise<string> => argon2id({ password: clean(password), salt: randomBytes(16), ...settings(cost), outputType: 'encoded' })

  return {
    hash,
    verify: (password, known) => argon2Verify({ password: clean(password), hash: known }),
    // A wrong password is tried on the lock and then against the hash, see auth.ts.
    pretend: async (password) => {
      await hash(password)
      await hash(password)
    },
    async lockWithPassword(key, account, password) {
      const salt = randomBytes(16)
      return { ...cost, salt: salt.toString('base64'), key: wrap(key, await fromPassword(password, salt, cost), `${account}/password`) }
    },
    lockWithCode(key, account, code) {
      const salt = randomBytes(16)
      return { salt: salt.toString('base64'), key: wrap(key, fromCode(readRecoveryCode(code) ?? code, salt), `${account}/recovery`) }
    },
    openWithPassword: async ({ salt, key, memory, rounds }, account, password) =>
      unwrap(key, await fromPassword(password, Buffer.from(salt, 'base64'), { memory, rounds }), `${account}/password`),
    openWithCode({ salt, key }, account, code) {
      const read = readRecoveryCode(code)
      return read ? unwrap(key, fromCode(read, Buffer.from(salt, 'base64')), `${account}/recovery`) : null
    }
  }
}
