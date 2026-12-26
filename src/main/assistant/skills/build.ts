import type { Skill } from './types'

/** The chat sends `/build something` to the planner. This only answers when there is nothing to build. */
export const buildSkill: Skill = {
  name: 'build',
  description: 'Make or change something in 3D, for example `/build a table with four legs`. This one uses your AI model',
  run: () =>
    'Say what to build after the command, for example `/build a table with four legs`. In Dashboard and Studio you can also just say it.'
}
