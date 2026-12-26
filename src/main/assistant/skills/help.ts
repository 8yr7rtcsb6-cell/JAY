import type { Skill } from './types'

export function createHelpSkill(skills: Skill[], invented: () => { command: string; about: string }[]): Skill {
  return {
    name: 'help',
    description: 'List every command',
    run: () => {
      const own = invented()
      return [
        'These commands run on your machine:',
        '',
        ...skills.map((skill) => `- \`/${skill.name}\`: ${skill.description}`),
        ...(own.length > 0 ? ['', 'Skills JAY made for itself:', '', ...own.map(({ command, about }) => `- \`/${command}\`: ${about}`)] : []),
        '',
        'Anything else you type goes to your local model.'
      ].join('\n')
    }
  }
}
