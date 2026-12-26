import { ProviderError } from '../assistant/providers/types'

const DETAIL_LENGTH = 300
/** Keys as the providers write them, also when partly masked, as in `sk-ab***xyz` or `****1234`. */
const KEY_LIKE = /\b(sk-|xai-|gsk_|AIza|AQ\.)[\w*.…-]{4,}|\*{2,}[\w-]+/g
/** Some services answer 400 or 403 instead of 402 when the money is gone. */
const OUT_OF_CREDIT = /credit balance|insufficient.{0,12}(balance|credit|quota|funds)|spending limit|(used|run) (all|out of).{0,30}credits?/i
const WRONG_KEY = /(incorrect|invalid) api.?key|api.?key.*(invalid|not valid|expired)/i

/** Providers sometimes repeat the key in an error, and errors end up on screen and in files. */
export function redact(text: string, key: string): string {
  const withoutKey = key ? text.split(key).join('[key hidden]') : text
  return withoutKey.replace(KEY_LIKE, '[key hidden]').slice(0, DETAIL_LENGTH)
}

/** Says what an HTTP failure means and what to do about it. `detail` is the provider's own text. */
export function httpError(name: string, status: number, detail: string, key: string): ProviderError {
  const safe = redact(detail, key)
  const said = safe ? ` ${name} says: ${safe}` : ''
  // Google and xAI answer 400 for a wrong key.
  if (status === 401 || (status === 400 && WRONG_KEY.test(detail))) {
    return new ProviderError(
      'connection',
      `${name} didn’t accept your API key. It may be mistyped, expired or revoked.`
    )
  }
  if (status === 402 || ((status === 400 || status === 403) && OUT_OF_CREDIT.test(detail))) {
    return new ProviderError('limit', `Your ${name} account is out of credit.`)
  }
  if (status === 403) return new ProviderError('connection', `${name} refused this request.${said}`)
  if (status === 404) return new ProviderError('failed', `${name} doesn’t offer this model to you.${said}`)
  if (status === 429) {
    return new ProviderError('limit', `${name} is limiting your requests, or your quota is used up.${said}`)
  }
  if (status >= 500) {
    return new ProviderError('failed', `${name} is having problems (HTTP ${status}). Try again in a moment.`)
  }
  return new ProviderError('failed', `${name} rejected the request (HTTP ${status}).${said}`)
}

/** The code, such as ETIMEDOUT, tells a slow connection from a blocked one. */
export const unreachable = (name: string, code = ''): ProviderError =>
  new ProviderError('failed', `Could not reach ${name}. Check your internet connection and try again.${code ? ` (${code})` : ''}`)

/** The connection ended before the reply did. Half an answer must never pass for a whole one. */
export const brokenOff = (name: string): ProviderError =>
  new ProviderError('failed', `The connection to ${name} broke off, so this reply isn’t complete. Try again.`)

export const declined = (name: string): ProviderError =>
  new ProviderError('failed', `${name} declined to answer this. Rephrase it, or try another model.`)

/** Ends a reply that ran into the length cap. It stays in the text so “continue” works. */
export function lengthNote(name: string, hasText: boolean): string {
  if (hasText) return '\n\n*This reply reached its length limit. Ask me to continue.*'
  throw new ProviderError(
    'failed',
    `${name} used the whole length limit on reasoning and never got to the answer. Try a shorter question.`
  )
}
