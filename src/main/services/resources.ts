import { app } from 'electron'
import { join } from 'node:path'

/** A folder of JAY's own files that native code opens itself. It can't look into the archive of an installed JAY. */
export const unpacked = (...parts: string[]): string => join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'), 'resources', ...parts)
