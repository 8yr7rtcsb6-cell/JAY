import type { PlanChoice } from './plans'

/** Services someone can sign in with instead of an email address. */
export const LOGINS = { google: 'Google', apple: 'Apple' } as const
export type LoginId = keyof typeof LOGINS
export const LOGIN_IDS = Object.keys(LOGINS) as LoginId[]

export interface AccountState {
  /** Email of whoever is signed in, or null. Apple can hide it, then it is empty. */
  email: string | null
  /** False when this computer has no safe place for the sign-in, so it ends with JAY. */
  remembers: boolean
  choice: PlanChoice | null
  /** Somebody signed in and hasn't picked a plan yet. */
  mustChoose: boolean
}
