// Refreshes src/main/cloud/prices.json from LiteLLM's open price list (MIT licence).
// Run with `npm run prices`. The app itself never downloads prices.
import { writeFile } from 'node:fs/promises'

const FILE = 'model_prices_and_context_window.json'
const SOURCE = `https://raw.githubusercontent.com/BerriAI/litellm/main/${FILE}`
const PROVIDERS = {
  anthropic: 'anthropic',
  openai: 'openai',
  gemini: 'google',
  xai: 'xai',
  deepseek: 'deepseek',
  mistral: 'mistral',
  groq: 'groq'
}
/** Replies are capped below this, so only smaller limits matter. */
const REPLY_CAP = 16000

const perMillion = (cost) => Number((cost * 1e6).toFixed(6))

function rates(entry, suffix = '') {
  const fields = {
    input: entry[`input_cost_per_token${suffix}`],
    output: entry[`output_cost_per_token${suffix}`],
    cached: entry[`cache_read_input_token_cost${suffix}`],
    cacheWrite: entry[`cache_creation_input_token_cost${suffix}`]
  }
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, cost]) => cost > 0)
      .map(([name, cost]) => [name, perMillion(cost)])
  )
}

function toPrice(entry) {
  const price = rates(entry)
  // The list uses 0 for "unknown" as well as "free", so neither is trusted.
  if (!price.input || !price.output) return null
  const threshold = Object.keys(entry)
    .map((key) => /^input_cost_per_token_above_(\d+)k_tokens$/.exec(key)?.[1])
    .find(Boolean)
  if (threshold) {
    const long = rates(entry, `_above_${threshold}k_tokens`)
    if (long.input && long.output) price.long = { over: Number(threshold) * 1000, ...long }
  }
  if (entry.max_output_tokens < REPLY_CAP) price.maxOutput = entry.max_output_tokens
  if (entry.supports_vision) price.vision = true
  return price
}

const response = await fetch(SOURCE)
if (!response.ok) throw new Error(`${SOURCE} answered with HTTP ${response.status}`)
const list = await response.json()

const models = Object.fromEntries(Object.values(PROVIDERS).map((id) => [id, {}]))
for (const [name, entry] of Object.entries(list)) {
  const provider = PROVIDERS[entry.litellm_provider]
  if (!provider || entry.mode !== 'chat' || name.startsWith('ft:')) continue
  const price = toPrice(entry)
  if (price) models[provider][name.replace(`${entry.litellm_provider}/`, '')] = price
}

const updated = new Date().toISOString().slice(0, 10)
const lines = Object.entries(models).map(([provider, prices]) => {
  const rows = Object.entries(prices).map(([name, price]) => `      ${JSON.stringify(name)}: ${JSON.stringify(price)}`)
  return `    ${JSON.stringify(provider)}: {\n${rows.join(',\n')}\n    }`
})
await writeFile(
  new URL('../src/main/cloud/prices.json', import.meta.url),
  `{\n  "source": "${SOURCE}",\n  "updated": "${updated}",\n  "models": {\n${lines.join(',\n')}\n  }\n}\n`
)
console.log(Object.entries(models).map(([id, prices]) => `${id}: ${Object.keys(prices).length}`).join('\n'))
