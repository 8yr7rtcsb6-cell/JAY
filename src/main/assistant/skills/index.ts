import type { TelemetryReader } from '../../services/telemetry'
import type { ChatProvider } from '../providers/types'
import { buildSkill } from './build'
import { createHelpSkill } from './help'
import { createModelsSkill } from './models'
import { createSystemSkill } from './system'
import { timeSkill } from './time'
import type { Skill } from './types'

interface Dependencies {
  telemetry: TelemetryReader
  provider: ChatProvider
  /** Whether Smart Mode picks the model for each message. */
  automatic: () => boolean
  /** Skills JAY made for itself. */
  invented?: () => { command: string; about: string }[]
}

/** Register new skills here. */
export function createSkills({ telemetry, provider, automatic, invented = () => [] }: Dependencies): Skill[] {
  const skills: Skill[] = [buildSkill, timeSkill, createSystemSkill(telemetry), createModelsSkill(provider, automatic)]
  return [createHelpSkill(skills, invented), ...skills]
}
