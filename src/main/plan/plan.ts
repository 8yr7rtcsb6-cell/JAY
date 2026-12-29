import type { Standing } from '@shared/admin'
import { LIMITS, PLAN_IDS, accessFor, isSold, refusalFor, type Access, type PlanId, type PremiumId, type Subscription } from '@shared/plans'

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
  /** For developers. A real paid period comes with `standing`, from the server's own table and from nowhere else. */
  preview?: { subscription: Subscription | null } | null
  /** The plan the user picked. It only counts while nobody is charged. */
  picked?: () => PlanId | null
  /** What the server last said about this account: paid, given, taken away, suspended. It is kept, so JAY still works offline. */
  standing?: () => Standing | null
  now: () => number
}

export function createPlan({ preview = null, now, picked = () => null, standing = () => null }: PlanOptions): Plan {
  const access = (): Access => accessFor({ now: now(), picked: picked(), standing: standing(), preview })
  const require = (feature: PremiumId): void => {
    if (!access().premium[feature]) throw new PlanError(refusalFor(feature))
  }
  return {
    access,
    require,
    requireSeats: (members) => {
      if (members > LIMITS.community.councilSeats && members > access().limits.councilSeats) require('council')
    }
  }
}

/** For developers: shows JAY as it will be once plans cost money, with `JAY_PREVIEW_PLAN`. */
export function previewOf(wanted: string | undefined, now: number): Pick<PlanOptions, 'preview'> {
  const plan = PLAN_IDS.find((id) => id === wanted)
  if (!plan || plan === 'enterprise') return {}
  return { preview: { subscription: isSold(plan) ? { plan, billing: 'annual', startedAt: now, paidUntil: now + 365 * 86_400_000, state: 'active' } : null } }
}
