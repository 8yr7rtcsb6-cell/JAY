import { modelLabel } from '@shared/providers'
import type { ChatProvider } from '../providers/types'
import type { Skill } from './types'

export function createModelsSkill(provider: ChatProvider, automatic: () => boolean): Skill {
  return {
    name: 'models',
    description: 'AI models you can use',
    run: async () => {
      const { online, models, cloud, activeModel } = await provider.status()
      const list = (names: string[]): string =>
        names
          .map((name) => `- \`${modelLabel(name)}\`${name === activeModel && !automatic() ? ' (in use)' : ''}`)
          .join('\n')
      const local = !online
        ? 'Ollama is not running, so I can’t list its models.'
        : models.length === 0
          ? 'Ollama is running but has no models installed.'
          : `On this computer:\n\n${list(models)}`
      const choice = automatic() ? '\n\nSmart Mode picks one for each message.' : ''
      return cloud.length > 0 ? `${local}\n\nThrough your own API keys:\n\n${list(cloud)}${choice}` : local + choice
    }
  }
}
