import { createRequire } from 'node:module'
import { join } from 'node:path'
import { app } from 'electron'
import { createUpdates, type Updates } from '../../../launcher/updates.cjs'
import source from '../../../launcher/source.json'
import { PROGRAM } from '../services/resources'

/** What the installer wrote down about itself. A JAY that runs from its source has nothing like it. */
function readInstalled(): { version: string; base: string } | null {
  if (!app.isPackaged) return null
  try {
    return createRequire(import.meta.url)(join(app.getAppPath(), 'launcher', 'about.json')) as { version: string; base: string }
  } catch {
    return null
  }
}

export const INSTALLED = readInstalled()
export const { address: ADDRESS, key: KEY } = source
export const updates: Updates = createUpdates({ folder: join(app.getPath('userData'), 'updates'), installed: INSTALLED ?? { version: '0.0.0', base: '' }, key: KEY })
/** The checksums of the window's files, when they come from an update. Those of an installed JAY are in its archive. */
export const SUMS = INSTALLED && updates.running(PROGRAM)?.sums
