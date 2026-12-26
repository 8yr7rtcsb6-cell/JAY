import type { Skill } from './types'

export function createHelpSkill(skills: Skill[]): Skill {
  return {
    name: 'help',
    description: 'List every command',
    run: () =>
      [
        'These commands run on your machine:',
        '',
        ...skills.map((skill) => `- \`/${skill.name}\`: ${skill.description}`),
        '',
        'Anything else you type goes to your local model.'
      ].join('\n')
  }
}
