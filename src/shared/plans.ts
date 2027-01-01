import type { Standing } from './admin'
import { NO_MEDIA, type MediaLimits } from './media'

import { CURRENCY, isBilling, isSold, PLAN_IDS, PRICES, SOLD, TEAM_NAME_MAX, TEAM_SEATS, type Billing, type PlanId, type SoldPlan } from '../../supabase/functions/jay/plans'

export { CURRENCY, isBilling, isSold, PLAN_IDS, PRICES, SOLD, TEAM_NAME_MAX, TEAM_SEATS, type Billing, type PlanId, type SoldPlan }

/**
 * What belongs to which plan. This is the only list: the main process decides from it, and Settings shows it.
 * Names and prices of what is sold are the server's too, so they stand beside it. Whether anything costs money
 * is decided there as well: once the owner has started it, `standing` says so.
 */
export const PLAN_NAMES: Record<PlanId, string> = { community: 'JAY Community', maker: 'JAY Maker', professional: 'JAY Professional', enterprise: 'JAY Enterprise' }
/** The same where there is little room. */
export const PLAN_SHORT: Record<PlanId, string> = { community: 'Community', maker: 'Maker', professional: 'Professional', enterprise: 'Enterprise' }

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
  simulation: { name: 'Extended simulations', about: 'Longer runs than the 10 seconds of Community.', ready: true },
  media: { name: 'Pictures and videos', about: 'Made from your words, on your own computer.', ready: true }
} as const satisfies Record<string, { name: string; about: string; ready: boolean }>

export type PremiumId = keyof typeof PREMIUM
export const PREMIUM_IDS = Object.keys(PREMIUM) as PremiumId[]

/** What each plan adds to the ones before it. */
const ADDS: Record<PlanId, readonly PremiumId[]> = { community: [], maker: ['cad', 'simulation', 'media'], professional: ['council', 'machines', 'automation'], enterprise: [] }
export const rankOf = (plan: PlanId): number => PLAN_IDS.indexOf(plan)
/** The smallest plan with this in it. */
export const firstWith = (id: PremiumId): PlanId => PLAN_IDS.find((plan) => ADDS[plan].includes(id)) ?? 'enterprise'
const has = (plan: PlanId, id: PremiumId): boolean => rankOf(plan) >= rankOf(firstWith(id))

export interface Limits {
  councilSeats: number
  simulationSeconds: number
  media: MediaLimits
}
export const LIMITS: Record<PlanId, Limits> = {
  community: { councilSeats: 3, simulationSeconds: 10, media: NO_MEDIA },
  maker: { councilSeats: 3, simulationSeconds: 30, media: { picture: 'standard', video: 'standard', videoSeconds: 5 } },
  professional: { councilSeats: 5, simulationSeconds: 60, media: { picture: 'large', video: 'large', videoSeconds: 15 } },
  enterprise: { councilSeats: 5, simulationSeconds: 180, media: { picture: 'finest', video: 'finest', videoSeconds: 30 } }
}

interface Feature {
  name: string
  about: string
  ready?: boolean
}
/** What each plan's card says on top of the plan before it. */
export const PLAN_FEATURES: Record<PlanId, readonly Feature[]> = {
  community: COMMUNITY,
  maker: [PREMIUM.cad, { name: PREMIUM.media.name, about: `Made on your own computer. Videos of up to ${LIMITS.maker.media.videoSeconds} seconds in 480p.` }, { name: 'Longer simulations', about: `Runs of up to ${LIMITS.maker.simulationSeconds} seconds instead of ${LIMITS.community.simulationSeconds}.` }],
  professional: [PREMIUM.council, PREMIUM.machines, { name: 'Longer, sharper videos', about: `Up to ${LIMITS.professional.media.videoSeconds} seconds in 720p, and pictures in Full HD.` }, { name: 'Extended simulations', about: `Runs of up to ${LIMITS.professional.simulationSeconds} seconds.` }, PREMIUM.automation],
  enterprise: [
    { name: 'A team', about: `You and up to ${TEAM_SEATS - 1} others share the plan. You decide who is in it.` },
    { name: 'The longest and finest videos', about: `Up to ${LIMITS.enterprise.media.videoSeconds} seconds, also by the full video model. Pictures large enough for print.` },
    { name: 'The longest simulations', about: `Runs of up to ${LIMITS.enterprise.simulationSeconds / 60} minutes.` }
  ]
}

/** A paid period, as the server vouches for it. */
export interface Subscription {
  plan: SoldPlan
  billing: Billing
  /** The moment the person confirmed. Every later period is counted from here. */
  startedAt: number
  paidUntil: number
  /** `ending` was cancelled and runs out. `unpaid` is a payment that failed and is tried again. */
  state: 'active' | 'ending' | 'unpaid'
}
/** A renewal can reach this computer late. */
const RENEWAL_SLACK_MS = 3 * 24 * 60 * 60_000
export const isPaid = ({ startedAt, paidUntil, state }: Subscription, now: number): boolean => now >= startedAt && now < paidUntil + (state === 'active' ? RENEWAL_SLACK_MS : 0)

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
  if (!(plan === 'community' || isSold(plan)) || !isBilling(billing) || typeof at !== 'number' || !Number.isFinite(at)) return null
  return { plan, billing, at }
}

/** A grant counts for this long without hearing from the server, so JAY still works offline. */
export const GRANT_TRUST_MS = 30 * 24 * 60 * 60_000

/** What someone can use right now. */
export interface Access {
  /** `test` is for the owner to try the payments out. */
  selling: 'test' | 'live' | null
  plan: PlanId
  /** Where the plan comes from when nobody bought it here: JAY's administrator decided, or a team shares its own. */
  decided: 'granted' | 'revoked' | 'suspended' | 'team' | null
  /** When a grant ends. Null for never. */
  until: number | null
  /** Whether they may pick a plan for nothing. */
  mayPick: boolean
  subscription: Subscription | null
  premium: Record<PremiumId, boolean>
  limits: Limits
}

interface Question {
  now: number
  /** What they picked themselves. Null for someone who was never asked. */
  picked?: PlanId | null
  /** What the server last said about them. */
  standing?: Standing | null
  /** For previews, in place of what the server said. */
  preview?: { subscription: Subscription | null } | null
}

/**
 * Without an online account, or before the server ever answered, someone has Community: a plan belongs to an account.
 * Plans cost money, whether payments have started or not. Only while the administrator lets people pick for free
 * does the plan they picked decide, and who didn't pick yet then has Professional. Otherwise only a paid period or a gift of JAY's administrator opens more than Community, whatever was
 * picked before. What the administrator took away stays closed either way.
 */
export function accessFor({ now, picked = null, standing = null, preview = null }: Question): Access {
  const selling = preview ? 'live' : (standing?.selling ?? null)
  const known = preview?.subscription ?? standing?.subscription ?? null
  const subscription = known && isPaid(known, now) ? known : null
  const isGift = standing !== null && !standing.suspended && standing.access !== 'revoked' && now < standing.at + GRANT_TRUST_MS
  const gift: PlanId | null = !isGift
    ? null
    : standing.role === 'owner'
      ? 'enterprise'
      : standing.given && (standing.until === null || now < standing.until)
        ? standing.given
        : null
  const closed = standing?.suspended ? 'suspended' : standing?.access === 'revoked' ? 'revoked' : null
  const paid = subscription?.plan ?? 'community'
  const shared: PlanId = isGift && standing.team?.isOpen && !standing.team.isOwner ? 'enterprise' : 'community'
  // A small gift doesn't take away a larger plan they pay for.
  const own = gift && rankOf(gift) >= rankOf(paid) ? gift : paid
  const decided = closed ?? (rankOf(shared) > rankOf(own) ? 'team' : gift === own ? 'granted' : null)
  const mayPick = standing !== null && selling !== 'live' && closed === null && gift === null && shared === 'community' && !subscription && standing.settings.openProfessional
  const theirs: readonly PlanId[] = closed ? [] : [gift ?? 'community', paid, shared, mayPick ? (picked ?? 'professional') : 'community']
  const plan = theirs.reduce<PlanId>((best, next) => (rankOf(next) > rankOf(best) ? next : best), 'community')
  const extra = (id: PremiumId): boolean => standing?.settings.community.includes(id) ?? false
  const premium = Object.fromEntries(PREMIUM_IDS.map((id) => [id, has(plan, id) || extra(id)])) as Record<PremiumId, boolean>
  const { councilSeats, simulationSeconds, media } = LIMITS[plan]
  return {
    selling,
    plan,
    decided,
    until: decided === 'granted' ? (standing?.until ?? null) : null,
    mayPick,
    subscription,
    premium,
    limits: {
      councilSeats: extra('council') ? Math.max(councilSeats, LIMITS.professional.councilSeats) : councilSeats,
      simulationSeconds: extra('simulation') ? Math.max(simulationSeconds, LIMITS.professional.simulationSeconds) : simulationSeconds,
      media: extra('media') && !has(plan, 'media') ? LIMITS.maker.media : media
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

export const refusalFor = (id: PremiumId): string => `This is part of ${PLAN_NAMES[firstWith(id)]} (${PREMIUM[id].name}). See Settings, Online account and plans.`
