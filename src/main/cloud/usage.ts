import { findProvider, type CloudProviderId } from '@shared/providers'
import type { CloudUsage } from '@shared/types'
import { isRecord } from '../services/guards'
import { createJsonFile } from '../services/jsonFile'

export interface UsageEntry {
  provider: CloudProviderId
  model: string
  inputTokens: number
  outputTokens: number
  /** US dollars. Null when the model has no known price. */
  cost: number | null
  /** True when JAY had to estimate the tokens, as for a reply that was stopped. */
  estimated: boolean
}

export interface UsageStore {
  /** One row per month, provider and model. */
  rows: () => CloudUsage[]
  record: (entry: UsageEntry) => Promise<void>
  /** US dollars this month, for one provider or for all of them. */
  spent: (provider?: CloudProviderId) => number
}

const NUMBERS = ['requests', 'inputTokens', 'outputTokens', 'cost', 'unpriced', 'estimated'] as const

function parseRow(value: unknown): CloudUsage | null {
  if (!isRecord(value)) return null
  const provider = findProvider(value['provider'])
  const { month, model } = value
  if (!provider || typeof model !== 'string') return null
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) return null
  const numbers = { requests: 0, inputTokens: 0, outputTokens: 0, cost: 0, unpriced: 0, estimated: 0 }
  for (const name of NUMBERS) {
    const amount = value[name]
    if (typeof amount !== 'number' || !(amount >= 0)) return null
    numbers[name] = amount
  }
  return { month, provider: provider.id, model, ...numbers }
}

/** Calendar month in the user's own time zone. */
export const monthOf = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

/** Counts tokens and money only. What was said is not in here. */
export async function createUsageStore(path: string, now: () => Date): Promise<UsageStore> {
  const file = createJsonFile(path)
  const saved = await file.read()
  let rows = Array.isArray(saved) ? saved.map(parseRow).filter((row) => row !== null) : []

  return {
    rows: () => rows,
    async record({ provider, model, inputTokens, outputTokens, cost, estimated }) {
      const month = monthOf(now())
      const same = (row: CloudUsage): boolean =>
        row.month === month && row.provider === provider && row.model === model
      const before = rows.find(same)
      const row: CloudUsage = {
        month,
        provider,
        model,
        requests: (before?.requests ?? 0) + 1,
        inputTokens: (before?.inputTokens ?? 0) + inputTokens,
        outputTokens: (before?.outputTokens ?? 0) + outputTokens,
        cost: (before?.cost ?? 0) + (cost ?? 0),
        unpriced: (before?.unpriced ?? 0) + (cost === null ? 1 : 0),
        estimated: (before?.estimated ?? 0) + (estimated ? 1 : 0)
      }
      rows = [row, ...rows.filter((entry) => !same(entry))]
      await file.write(rows)
    },
    spent: (provider) => {
      const month = monthOf(now())
      return rows
        .filter((row) => row.month === month && (!provider || row.provider === provider))
        .reduce((sum, row) => sum + row.cost, 0)
    }
  }
}
