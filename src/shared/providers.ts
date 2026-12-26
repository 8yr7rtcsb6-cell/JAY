/** AI services people can connect with their own API key. All of them are optional. */
export const CLOUD_PROVIDERS = [
  {
    id: 'anthropic',
    name: 'Claude',
    company: 'Anthropic',
    keysUrl: 'https://platform.claude.com/settings/keys',
    pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing'
  },
  {
    id: 'openai',
    name: 'ChatGPT',
    company: 'OpenAI',
    keysUrl: 'https://platform.openai.com/api-keys',
    pricingUrl: 'https://openai.com/api/pricing'
  },
  {
    id: 'google',
    name: 'Gemini',
    company: 'Google',
    keysUrl: 'https://aistudio.google.com/apikey',
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing'
  },
  {
    id: 'xai',
    name: 'Grok',
    company: 'xAI',
    keysUrl: 'https://console.x.ai',
    pricingUrl: 'https://docs.x.ai/developers/pricing'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    company: 'DeepSeek',
    keysUrl: 'https://platform.deepseek.com/api_keys',
    pricingUrl: 'https://api-docs.deepseek.com/quick_start/pricing'
  },
  {
    id: 'mistral',
    name: 'Mistral',
    company: 'Mistral AI',
    keysUrl: 'https://console.mistral.ai/api-keys',
    pricingUrl: 'https://mistral.ai/pricing/api'
  },
  {
    id: 'groq',
    name: 'Groq',
    company: 'Groq',
    keysUrl: 'https://console.groq.com/keys',
    pricingUrl: 'https://groq.com/pricing'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    company: 'OpenRouter',
    keysUrl: 'https://openrouter.ai/settings/keys',
    pricingUrl: 'https://openrouter.ai/models'
  }
] as const

export type CloudProviderInfo = (typeof CLOUD_PROVIDERS)[number]
export type CloudProviderId = CloudProviderInfo['id']

export const findProvider = (id: unknown): CloudProviderInfo | undefined =>
  CLOUD_PROVIDERS.find((provider) => provider.id === id)

/** Ollama's names can't contain this, so the two kinds of model never clash. */
const SEPARATOR = '::'

export const cloudModelId = (provider: CloudProviderId, model: string): string =>
  `${provider}${SEPARATOR}${model}`

/** Null for a local model. */
export function parseCloudModel(id: string): { provider: CloudProviderInfo; model: string } | null {
  const index = id.indexOf(SEPARATOR)
  const provider = index > 0 ? findProvider(id.slice(0, index)) : undefined
  return provider ? { provider, model: id.slice(index + SEPARATOR.length) } : null
}

export const isCloudModel = (id: string): boolean => parseCloudModel(id) !== null

/** How a model is shown to people. */
export function modelLabel(id: string): string {
  const cloud = parseCloudModel(id)
  return cloud ? `${cloud.provider.name} · ${cloud.model}` : id
}
