import { TEAM_NAME_MAX, TEAM_SEATS } from '../../supabase/functions/jay/plans'

/** People who share one Enterprise plan. */
export interface Team {
  name: string
  /** Email of whoever has the plan. Empty when Apple hides it. */
  owner: string
  isOwner: boolean
  /** False while the owner has no Enterprise plan. The team stays and opens again with it. */
  isOpen: boolean
  seats: number
  /** Only its owner sees these two. */
  members: { id: string; email: string; joinedAt: number }[]
  invites: { id: string; until: number }[]
}
export interface TeamState {
  team: Team | null
  /** Whether they have Enterprise themselves, not only from a team. */
  mayMake: boolean
  /** For whoever is invited. Shown once. */
  code: string | null
}

export type TeamAction =
  | { action: 'look' | 'invite' | 'leave' | 'end' }
  | { action: 'make' | 'rename'; name: string }
  | { action: 'uninvite' | 'remove'; id: string }
  | { action: 'join'; code: string }

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const words = (value: unknown): string => (typeof value === 'string' ? value : '')
const moment = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : [])
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Checks what the window asks for before it goes anywhere. */
export function parseTeamAction(value: unknown): TeamAction {
  const { action, name, id, code } = record(value)
  switch (action) {
    case 'look':
    case 'invite':
    case 'leave':
    case 'end':
      return { action }
    case 'make':
    case 'rename':
      if (typeof name === 'string' && name.trim() && name.length <= TEAM_NAME_MAX) return { action, name: name.trim() }
      break
    case 'uninvite':
    case 'remove':
      if (typeof id === 'string' && ID.test(id)) return { action, id }
      break
    case 'join':
      if (typeof code === 'string' && code.length <= 100) return { action, code }
  }
  throw new TypeError('Nothing that can be done with a team')
}

export function readTeamState(value: unknown): TeamState {
  const { team, mayMake, code } = record(value)
  const read = record(team)
  return {
    mayMake: mayMake === true,
    code: typeof code === 'string' ? code : null,
    team: words(read['name'])
      ? {
          name: words(read['name']), owner: words(read['owner']), isOwner: read['isOwner'] === true, isOpen: read['isOpen'] === true, seats: moment(read['seats']) || TEAM_SEATS,
          members: list(read['members']).map((entry) => ({ id: words(entry['id']), email: words(entry['email']), joinedAt: moment(entry['joinedAt']) })),
          invites: list(read['invites']).map((entry) => ({ id: words(entry['id']), until: moment(entry['until']) }))
        }
      : null
  }
}
