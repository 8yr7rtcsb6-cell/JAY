import type { Standing } from '@shared/admin'
import { CHARGING, LIMITS, accessFor, refusalFor, type Access, type PlanId, type PremiumId, type Subscription } from '@shared/plans'

/** Something the user's plan doesn't include. The message is meant for them. */
export class PlanError extends Error {}

export interface Plan {
  access: () => Access
  /** Throws a PlanError when the plan doesn't include it. */
  require: (feature: PremiumId) => void
  /** The same for a council with so many members. */
  requireSeats: (members: number) => void
}

export interface PlanOptions {
  /**
   * The paid period, or null. Payments plug in here and nowhere else. It has to return only what was
   * checked against the seller's signature, and keep the last answer so that JAY still works offline.
   */
  subscription: () => Subscription | null
  /** The plan the user picked. It only counts while nobody is charged. */
  picked?: () => PlanId | null
  /** What the server last said about this account: given, taken away, suspended. */
  standing?: () => Standing | null
  now: () => number
  charging?: boolean
}

export function createPlan({ subscription, now, picked = () => null, standing = () => null, charging = CHARGING }: PlanOptions): Plan {
  const access = (): Access => accessFor(subscription(), now(), charging, picked(), standing())
  const require = (feature: PremiumId): void => {
    if (!access().premium[feature]) throw new PlanError(refusalFor(feature))
  }
  return {
    access,
    require,
    requireSeats: (members) => {
      if (members > LIMITS.community.councilSeats) require('council')
    }
  }
}

const PREVIEWS: Record<string, PlanId> = { community: 'community', professional: 'professional' }

/** For developers: shows JAY as it will be once plans count, with `JAY_PREVIEW_PLAN`. */
export function previewOf(wanted: string | undefined, now: number): Pick<PlanOptions, 'subscription' | 'charging'> {
  const plan = PREVIEWS[wanted ?? '']
  if (!plan) return { subscription: () => null }
  const day = 86_400_000
  const paid: Subscription = { billing: 'annual', startedAt: now, paidUntil: now + 365 * day }
  return { charging: true, subscription: () => (plan === 'professional' ? paid : null) }
}
