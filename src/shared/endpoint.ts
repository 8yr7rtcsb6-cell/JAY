/** True when the server runs on the same computer as JAY. */
export function isLocalEndpoint(endpoint: string): boolean {
  return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(endpoint).hostname)
}

/** What local-only mode says when something would leave this computer. */
export const LOCAL_ONLY = 'Local-only mode is on, so JAY didn’t use the network. You can change that in Settings, under Privacy.'

/** Returns a clean http(s) base URL without a trailing slash, or null if it is not one. */
export function normalizeEndpoint(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
  } catch {
    return null
  }
}
