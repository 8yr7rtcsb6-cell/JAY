import type { Skill } from './types'

export const timeSkill: Skill = {
  name: 'time',
  description: 'Local date and time',
  run: () => {
    const now = new Date()
    const time = now.toLocaleTimeString(undefined, { timeStyle: 'short' })
    const date = now.toLocaleDateString(undefined, { dateStyle: 'full' })
    return `It's **${time}** on ${date}.`
  }
}
