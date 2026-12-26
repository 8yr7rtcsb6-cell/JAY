import { readChoice, type PlanChoice } from '@shared/plans'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'

export interface ChoiceStore {
  /** Null until the user was asked. */
  get: () => PlanChoice | null
  set: (choice: PlanChoice) => Promise<void>
  /** After signing out. Professional belongs to an account, so Community is what remains. */
  leave: (now: number) => Promise<void>
}

export async function createChoiceStore(file: JsonFile): Promise<ChoiceStore> {
  const saved = await file.read()
  const known = readChoice(saved)
  let choice: PlanChoice | null = known && { ...known, account: isRecord(saved) && typeof saved['account'] === 'string' ? saved['account'] : null }
  const set = async (next: PlanChoice): Promise<void> => {
    choice = next
    await file.write(next)
  }
  return {
    get: () => choice,
    set,
    leave: async (now) => {
      if (choice?.account) await set({ plan: 'community', billing: choice.billing, at: now, account: null })
    }
  }
}
