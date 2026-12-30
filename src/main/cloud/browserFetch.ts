import { session } from 'electron'
import { RELEASE } from '@shared/about'
import type { Fetch } from './http'

/**
 * Calls services the way a browser does. Node's own `fetch` knows nothing of the system's proxy, VPN rules and
 * certificates, so some networks cut it off where every browser works.
 * The session is JAY's own, lives in memory only and keeps no cookies.
 */
export function createBrowserFetch(): Fetch {
  const services = session.fromPartition('services', { cache: false })
  // Otherwise Chromium downloads a dictionary from Google.
  services.setSpellCheckerEnabled(false)
  if (process.platform !== 'darwin') services.setSpellCheckerLanguages([])
  // The default name tells every service which Electron and system this is.
  services.setUserAgent(`JAY/${RELEASE.version}`)
  return (url, init) => services.fetch(String(url), { ...init, credentials: 'omit' })
}
