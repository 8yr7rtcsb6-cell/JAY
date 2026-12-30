import { app, utilityProcess, type ForkOptions, type UtilityProcess } from 'electron'
import { join } from 'node:path'

/** Where the code that runs lies. In an updated JAY that isn't the installed program, which `app.getAppPath()` names. */
export const PROGRAM = join(import.meta.dirname, '..', '..')

/** Starts a helper process. The code of an update has to be shown the way to the installed packages first. */
export const helper = (entry: string, options: ForkOptions): UtilityProcess =>
  entry.startsWith(app.getAppPath()) ? utilityProcess.fork(entry, [], options) : utilityProcess.fork(join(app.getAppPath(), 'launcher', 'child.cjs'), [entry], options)

/** A folder of JAY's own files that native code opens itself. It can't look into the archive of an installed JAY. */
export const unpacked = (...parts: string[]): string => join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'), 'resources', ...parts)
