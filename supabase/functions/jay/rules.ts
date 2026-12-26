/** What an email address and a password have to be, on people's computers and on the server alike. */

export const PASSWORD = { min: 12, max: 128 }
export const EMAIL_MAX = 254

const COMMON = ['password', 'passwort', 'qwerty', 'azerty', 'qwertz', 'letmein', 'welcome', 'iloveyou', 'administrator', 'trustno1', 'football', 'baseball', 'dragon', 'monkey', 'sunshine', 'princess', 'superman', 'changeme', 'jayjayjay']
const RUNS = ['01234567890123456789', '98765432109876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '1q2w3e4r5t6y7u8i9o0p']

/** Why this password isn't good enough, or null. Length counts, not strange characters. */
export function passwordProblem(password: string, email = ''): string | null {
  const length = [...password].length
  if (length < PASSWORD.min) return `Use at least ${PASSWORD.min} characters. A few unrelated words work well.`
  if (length > PASSWORD.max) return `Use at most ${PASSWORD.max} characters.`
  const plain = password.toLowerCase()
  if (new Set(plain).size < 5) return 'This repeats the same few characters. Use something less regular.'
  const name = email.toLowerCase().split('@')[0] ?? ''
  if (name.length >= 4 && plain.includes(name)) return 'Don’t use your email address in it.'
  // What is left once the guessable part is gone has to stand on its own.
  const rest = [...COMMON, ...RUNS.flatMap((run) => [run.slice(0, 10), run.slice(0, 8), run.slice(0, 6), run.slice(1, 9)])].reduce((text, part) => text.replaceAll(part, ''), plain)
  return rest.length < 8 ? 'This is one of the first passwords people try. Use something else.' : null
}

export const cleanEmail = (email: string): string => email.normalize('NFKC').trim().toLowerCase()
export const isEmail = (email: string): boolean => email.length <= EMAIL_MAX && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(email)
