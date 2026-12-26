import { argon2id, argon2Verify } from 'hash-wasm'

/**
 * OWASP's least for Argon2id is 19 MiB and two rounds. The server is allowed two seconds of processor time per
 * request, so it takes one round more and leaves the memory. The cost is stored with each hash and can be raised.
 */
const COST = { memorySize: 19_456, iterations: 3, parallelism: 1, hashLength: 32 }

/** 32 characters without the ones people mix up. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const clean = (password: string): string => password.normalize('NFKC')
const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
const random = (length: number): Uint8Array => crypto.getRandomValues(new Uint8Array(length))

export const hashPassword = (password: string): Promise<string> => argon2id({ ...COST, password: clean(password), salt: random(16), outputType: 'encoded' })

let nobody: Promise<string> | null = null
/** Takes as long without an account, so the time doesn't tell which addresses have one. */
export async function checkPassword(password: string, hash: string | null): Promise<boolean> {
  nobody ??= hashPassword(hex(random(16)))
  // Argon2 refuses an empty one, which would say so by the time it takes.
  const fits = await argon2Verify({ password: clean(password) || ' ', hash: hash ?? (await nobody) })
  return hash !== null && password !== '' && fits
}

/** For what is random enough by itself: tokens and recovery codes. */
export const fingerprint = async (text: string): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))

export const newToken = (): string => btoa(String.fromCharCode(...random(32))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** 160 random bits, in groups of four, like the code for an account on one computer. */
export function newCode(): string {
  const bits = [...random(20)].map((byte) => byte.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{5}/g) ?? []).map((five) => LETTERS.charAt(parseInt(five, 2))).join('').replace(/.{4}(?=.)/g, '$&-')
}
/** Forgives small letters, missing dashes, and O, I and L for the numbers they look like. */
export function readCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return code.length === 32 && [...code].every((letter) => LETTERS.includes(letter)) ? code : null
}
