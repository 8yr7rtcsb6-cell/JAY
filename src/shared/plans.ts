import type { Standing } from './admin'

/**
 * What belongs to which plan. This is the only list: the main process decides from it, and Settings shows it.
 *
 * While this is false, nobody is charged and Professional is free to pick. It is the one switch to turn later,
 * once JAY can check that someone has paid (see `src/main/plan/plan.ts`).
 */
export const CHARGING: boolean = false

export type PlanId = 'community' | 'professional'
export type Billing = 'monthly' | 'annual'

export const PLAN_NAMES: Record<PlanId, string> = { community: 'JAY Community', professional: 'JAY Professional' }

/** In pence, so that no sum is ever off by a rounding error. */
export const PRICES: Record<Billing, number> = { monthly: 999, annual: 9999 }
export const CURRENCY = 'GBP'

/** What everyone gets, also once plans count. */
export const COMMUNITY = [
  { name: 'Local AI', about: 'Chat with models on your own computer, and a council of three.' },
  { name: 'Voice assistant', about: '“Hey JAY”, speech and spoken replies.' },
  { name: 'Camera vision', about: 'Live video, photos and showing JAY a picture.' },
  { name: 'Hand tracking', about: 'Both hands, also for moving 3D objects.' },
  { name: 'Basic 3D modelling', about: 'The Studio, your own models, exact parts and simulated machines.' },
  { name: 'Personal API keys', about: 'Any supported service, with your own limits.' },
  { name: 'Project storage', about: 'Projects, history, backups and the cloud copy.' }
] as const

/** `ready` is false for what doesn't exist yet, so that the page never promises something that isn't there. */
export const PREMIUM = {
  council: { name: 'Advanced AI Council', about: 'All five specialists at once.', ready: true },
  cad: { name: 'Advanced CAD tools', about: 'Drawings, overlap checks, STEP import and editing with Blender.', ready: true },
  machines: { name: 'Manufacturing integrations', about: 'Real printers, mills, lasers and robot arms, and files from OrcaSlicer.', ready: true },
  automation: { name: 'Professional automation', about: 'Tasks that run by themselves.', ready: false },
  simulation: { name: 'Extended simulations', about: 'Runs of up to 60 seconds instead of 10.', ready: true }
} as const satisfies Record<string, { name: string; about: string; ready: boolean }>

export type PremiumId = keyof typeof PREMIUM
export const PREMIUM_IDS = Object.keys(PREMIUM) as PremiumId[]

export interface Limits {
  councilSeats: number
  simulationSeconds: number
}
export const LIMITS: Record<PlanId, Limits> = {
  community: { councilSeats: 3, simulationSeconds: 10 },
  professional: { councilSeats: 5, simulationSeconds: 60 }
}

/** A paid period. Nothing creates one yet. */
export interface Subscription {
  billing: Billing
  /** The moment the person confirmed. Every later period is counted from here. */
  startedAt: number
  paidUntil: number
}

/** What someone picked. A wish, never a payment and never a promise to pay. */
export interface PlanChoice {
  plan: PlanId
  billing: Billing
  /** When they pressed the button. */
  at: number
  /** Whose choice it is. Null for someone without an account. */
  account: string | null
}

/** Reads a choice from a file or from the account. Both can hold anything. */
export function readChoice(value: unknown): Pick<PlanChoice, 'plan' | 'billing' | 'at'> | null {
  if (typeof value !== 'object' || value === null) return null
  const { plan, billing, at } = value as Record<string, unknown>
  if ((plan !== 'community' && plan !== 'professional') || (billing !== 'monthly' && billing !== 'annual') || typeof at !== 'number' || !Number.isFinite(at)) return null
  return { plan, billing, at }
}

/** A grant counts for this long without hearing from the server, so JAY still works offline. */
export const GRANT_TRUST_MS = 30 * 24 * 60 * 60_000

/** What someone can use right now. */
export interface Access {
  charging: boolean
  plan: PlanId
  /** What JAY's administrator decided about this account, when that is what counts. */
  decided: 'granted' | 'revoked' | 'suspended' | null
  /** When a grant ends. Null for never. */
  until: number | null
  /** False when the administrator doesn't let people pick Professional themselves. */
  mayPick: boolean
  subscription: Subscription | null
  premium: Record<PremiumId, boolean>
  limits: Limits
}

/**
 * While nobody is charged, the plan someone picked decides, and Professional costs nothing. Who was never asked has
 * everything. Once plans cost money, only a paid period or a gift of JAY's administrator opens Professional, whatever
 * was picked before. What the administrator took away stays closed either way.
 */
export function accessFor(subscription: Subscription | null, now: number, charging = CHARGING, picked: PlanId | null = null, standing: Standing | null = null): Access {
  const paid = subscription !== null && now >= subscription.startedAt && now < subscription.paidUntil
  const decided = !standing
    ? null
    : standing.suspended
      ? 'suspended'
      : standing.access === 'revoked'
        ? 'revoked'
        : (standing.role === 'owner' || standing.access === 'granted') && (standing.until === null || now < standing.until) && now < standing.at + GRANT_TRUST_MS
          ? 'granted'
          : null
  const mayPick = !charging && decided === null && (standing?.settings.openProfessional ?? true)
  const open = decided === 'granted' || (decided === null && (paid || (mayPick && picked !== 'community')))
  const premium = Object.fromEntries(PREMIUM_IDS.map((id) => [id, open || (standing?.settings.community.includes(id) ?? false)])) as Record<PremiumId, boolean>
  return {
    charging,
    plan: open ? 'professional' : 'community',
    decided,
    until: decided === 'granted' ? (standing?.until ?? null) : null,
    mayPick,
    subscription: paid ? subscription : null,
    premium,
    limits: {
      councilSeats: LIMITS[premium.council ? 'professional' : 'community'].councilSeats,
      simulationSeconds: LIMITS[premium.simulation ? 'professional' : 'community'].simulationSeconds
    }
  }
}

/**
 * When a period that began at `startedAt` ends. Always counted from the very first moment:
 * someone who starts on 31 January pays on 28 February and then on 31 March, not on the 28th for ever.
 */
export function periodEnd(startedAt: number, billing: Billing, periods = 1): number {
  const start = new Date(startedAt)
  const end = new Date(startedAt)
  // The first of the month, because adding a month to the 31st can skip one.
  end.setUTCDate(1)
  end.setUTCMonth(start.getUTCMonth() + periods * (billing === 'annual' ? 12 : 1))
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay))
  return end.getTime()
}

const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: CURRENCY })
export const priceText = (pence: number): string => money.format(pence / 100)

export const refusalFor = (id: PremiumId): string => `This is part of JAY Professional (${PREMIUM[id].name}). See Settings, Account and plans.`
