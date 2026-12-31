/** The plans and what they cost, for the server that asks for the money and for the program that shows the price. */

/** From the smallest to the largest. Each one has everything the ones before it have. */
export const PLAN_IDS = ['community', 'maker', 'professional', 'enterprise'] as const
export type PlanId = (typeof PLAN_IDS)[number]
export type Billing = 'monthly' | 'annual'

/** The ones someone can subscribe to. An administrator can give any of them away. */
export const SOLD = ['maker', 'professional', 'enterprise'] as const
export type SoldPlan = (typeof SOLD)[number]

/** In pence, so that no sum is ever off by a rounding error. */
export const PRICES: Record<SoldPlan, Record<Billing, number>> = {
  maker: { monthly: 499, annual: 4999 },
  professional: { monthly: 999, annual: 9999 },
  enterprise: { monthly: 1999, annual: 19999 }
}
export const CURRENCY = 'GBP'

/** How many people share one Enterprise plan, with the one who has it. */
export const TEAM_SEATS = 5
export const TEAM_NAME_MAX = 60

export const isSold = (plan: unknown): plan is SoldPlan => SOLD.some((id) => id === plan)
export const isBilling = (billing: unknown): billing is Billing => billing === 'monthly' || billing === 'annual'
