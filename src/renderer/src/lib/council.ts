import { COUNCIL_ROLES, type CouncilRole, type CouncilSeating, type CouncilSetup } from '@shared/council'
import { isCloudModel, parseCloudModel } from '@shared/providers'
import type { ProviderStatus } from '@shared/types'

/** Three seats suit most questions and keep a council on one computer reasonably quick. */
const DEFAULT_SEATS: CouncilRole[] = ['reasoning', 'research', 'engineering']

/** The chair is empty when nobody can take it. */
export type Seating = CouncilSeating

/**
 * Fills the seats from what the user chose. Seats without a choice get a local model,
 * never a paid one, so a cloud model only joins because the user picked it.
 * In Eco Mode a local model keeps the seat warm for a paid one.
 * With fewer `seats` than choices, the last ones wait. The choice itself is kept.
 */
export function seatCouncil(setup: CouncilSetup, provider: ProviderStatus | null, eco = false, seats: number = COUNCIL_ROLES.length): Seating {
  const { models: local = [], cloud = [], activeModel = null } = provider ?? {}
  const isThere = (model: string): boolean => local.includes(model) || cloud.includes(model)

  const members = COUNCIL_ROLES.flatMap(({ id: role }) => {
    const chosen = setup.seats[role]
    if (chosen === '') return []
    if (chosen !== undefined && isThere(chosen)) return [{ role, model: chosen }]
    if (chosen !== undefined && isCloudModel(chosen) && !eco) return []
    const place = DEFAULT_SEATS.indexOf(role)
    if (chosen === undefined && place < 0) return []
    const model = local[Math.max(place, 0) % local.length]
    return model ? [{ role, model }] : []
  })
  const active = activeModel && !isCloudModel(activeModel) ? activeModel : null
  const chair = setup.chair && isThere(setup.chair) ? setup.chair : (active ?? local[0] ?? '')
  return { members: members.slice(0, seats), chair }
}

export interface PaidShare {
  /** Paid replies in one full run. */
  replies: number
  /** Who gets to read the question and the answers. */
  companies: string[]
}

/** Members answer and critique, the chair compares and combines. */
export function paidShare({ members, chair }: Seating): PaidShare {
  const paid = [...members.map(({ model }) => model), chair].flatMap((model) => parseCloudModel(model) ?? [])
  return {
    replies: paid.length * 2,
    companies: [...new Set(paid.map(({ provider }) => provider.company))]
  }
}
