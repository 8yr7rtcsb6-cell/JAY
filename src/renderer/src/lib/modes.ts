import { parseCloudModel } from '@shared/providers'
import type { Mode, ProviderStatus, Settings } from '@shared/types'
import { usePlan } from '@/stores/plan'
import { paidShare, seatCouncil, type Seating } from './council'

export const MODE_NAMES: Record<Mode, string> = { eco: 'Eco', smart: 'Smart', council: 'Council' }

export const listFormat = new Intl.ListFormat('en')

const companiesOf = (models: string[]): string[] => [
  ...new Set(models.flatMap((id) => parseCloudModel(id)?.provider.company ?? []))
]

/** Paid models Smart Mode may choose from right now. */
export const authorisedNow = ({ smart }: Settings, provider: ProviderStatus | null): string[] =>
  smart.authorised.filter((id) => provider?.cloud.includes(id))

/** Council seats under the current settings and plan. In Eco Mode everyone runs on this computer. */
export const currentSeating = (settings: Settings, provider: ProviderStatus | null): Seating =>
  seatCouncil(settings.council, provider, settings.mode === 'eco', usePlan.getState().access.limits.councilSeats)

export interface Reach {
  /** Companies a message can be sent to in this mode. */
  companies: string[]
  /** False when JAY decides per message, so it may also stay here. */
  always: boolean
}

export function reachOf(settings: Settings, provider: ProviderStatus | null): Reach {
  const { mode, smart } = settings
  if (mode === 'eco') return { companies: [], always: true }
  if (mode === 'council') return { companies: paidShare(currentSeating(settings, provider)).companies, always: true }
  const authorised = authorisedNow(settings, provider)
  if (!smart.pinned || !provider || ![...provider.models, ...provider.cloud].includes(smart.pinned)) {
    return { companies: companiesOf(authorised), always: false }
  }
  const pinned = companiesOf([smart.pinned])
  // A fallback can also reach the other services.
  if (pinned.length === 0 || smart.fallback !== 'authorised') return { companies: pinned, always: true }
  const companies = companiesOf([smart.pinned, ...authorised])
  return { companies, always: companies.length === 1 }
}
