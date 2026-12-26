import type { CloudProviderId } from '@shared/providers'
import type { CloudState } from '@shared/types'

export function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** US dollars, for one service or for all of them. */
export const spentThisMonth = ({ usage }: CloudState, provider?: CloudProviderId): number =>
  usage.filter((row) => row.month === currentMonth() && (!provider || row.provider === provider)).reduce((sum, { cost }) => sum + cost, 0)
