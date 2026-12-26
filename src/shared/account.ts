import type { PlanChoice } from './plans'

/** Services someone can sign in with instead of an email address. */
export const LOGINS = { google: 'Google', apple: 'Apple' } as const
export type LoginId = keyof typeof LOGINS
export const LOGIN_IDS = Object.keys(LOGINS) as LoginId[]

export interface AccountState {
  /** Email of whoever is signed in, or null. Apple can hide it, then it is empty. */
  email: string | null
  choice: PlanChoice | null
  /** Somebody signed in and hasn't picked a plan yet. */
  mustChoose: boolean
  /** They came in through the link for a forgotten password. */
  mustSetPassword: boolean
  /** They showed that the address is theirs. */
  confirmed: boolean
  /** Opened from JAY's first page, so one password is meant for both. */
  linked: boolean
  /** Only in the answer to making an account. It is shown once. */
  recovery: string | null
}
