import type { Folder } from './library'
import type { CollectionName, Library } from './types'

/** Which part of the library also goes to the user's Supabase account, and whether by itself. */
export interface CloudCopySettings {
  auto: boolean
  kinds: CollectionName[]
}

export interface CloudCopyState {
  /** Email of whoever is signed in, or null. */
  account: string | null
  /** False when this computer has no safe place for the sign-in, so it ends with JAY. */
  remembers: boolean
  /** When everything was last up to date. */
  at: number | null
}

export interface Credentials {
  email: string
  password: string
  /** Makes a new account. */
  create: boolean
}
export const PASSWORD_LENGTH = { min: 8, max: 72 }

/** What came from other computers, for the window to show. */
export interface CloudCopyResult {
  state: CloudCopyState
  put: { [Name in CollectionName]?: Library[Name] }
  remove: { kind: CollectionName; id: string }[]
  folders: Folder[]
  filing: Record<string, string>
  sent: number
  /** Things that were changed on two computers. Both are kept. */
  doubled: number
  /** Things that stayed here because they are too large. */
  tooLarge: number
  /** Things a newer JAY made. They wait until this one is updated. */
  tooNew: number
}
