import { access, constants, readdir, stat } from 'node:fs/promises'
import { basename, delimiter, dirname, join } from 'node:path'
import { TOOL_INFO, TOOLS, type ToolId, type ToolStatus } from '@shared/engineering'
import { isRecord } from '../services/guards'
import type { JsonFile } from '../services/jsonFile'
import { WorkError } from './launch'
import type { Runner } from './runner'

export interface Toolbox {
  /** Looks for the programs and tries each with a small job. The answer is kept until `fresh`. */
  status: (fresh?: boolean) => Promise<ToolStatus[]>
  /** The user's own pick. Null goes back to looking for it. */
  choose: (tool: ToolId, path: string | null) => Promise<ToolStatus[]>
  /** The program to start. Fails with what to do when there is none. */
  command: (tool: ToolId) => Promise<string>
}

const isProgram = async (path: string): Promise<boolean> => {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** Folders like "Blender 4.5" and "Blender 5.1", the newest first. */
async function versions(folder: string, name: RegExp): Promise<string[]> {
  const entries = await readdir(folder).catch(() => [])
  return entries
    .filter((entry) => name.test(entry))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((entry) => join(folder, entry))
}

const NAMES: Record<ToolId, string[]> = {
  freecad: ['freecadcmd', 'FreeCADCmd', 'freecadcmd-daily'],
  blender: ['blender'],
  orcaslicer: ['orca-slicer', 'OrcaSlicer', 'orcaslicer']
}
const APPS: Record<ToolId, string> = { freecad: 'FreeCAD.app', blender: 'Blender.app', orcaslicer: 'OrcaSlicer.app' }

/** Where the programs usually are. FreeCAD's version without a window is a program of its own. */
async function usualPlaces(tool: ToolId): Promise<string[]> {
  const { env, platform } = process
  if (platform === 'win32') {
    const roots = [env['ProgramFiles'], env['LOCALAPPDATA'] && join(env['LOCALAPPDATA'], 'Programs')].filter((root) => !!root) as string[]
    const found: string[] = []
    for (const root of roots) {
      if (tool === 'orcaslicer') found.push(join(root, 'OrcaSlicer', 'orca-slicer.exe'))
      else if (tool === 'freecad') found.push(...(await versions(root, /^FreeCAD/i)).map((folder) => join(folder, 'bin', 'freecadcmd.exe')))
      else found.push(...(await versions(join(root, 'Blender Foundation'), /^Blender/i)).map((folder) => join(folder, 'blender.exe')))
    }
    return found
  }
  const names = NAMES[tool]
  const folders = (env['PATH'] ?? '').split(delimiter).filter((folder) => folder.startsWith('/'))
  const onPath = [...folders, '/usr/local/bin', '/opt/homebrew/bin', '/snap/bin'].flatMap((folder) => names.map((name) => join(folder, name)))
  if (platform !== 'darwin') return onPath
  const apps = ['/Applications', join(env['HOME'] ?? '/', 'Applications')]
  return [...apps.flatMap((folder) => insideApp(tool, join(folder, APPS[tool]))), ...onPath]
}

const insideApp = (tool: ToolId, app: string): string[] =>
  tool === 'freecad'
    ? [join(app, 'Contents', 'Resources', 'bin', 'freecadcmd'), join(app, 'Contents', 'MacOS', 'FreeCADCmd')]
    : [join(app, 'Contents', 'MacOS', tool === 'blender' ? 'Blender' : 'OrcaSlicer')]

/** People pick the icon they know. For FreeCAD the program without a window sits beside it. */
function meant(tool: ToolId, path: string): string[] {
  if (/\.app\/?$/i.test(path)) return insideApp(tool, path)
  if (tool === 'freecad' && /^freecad(?:\.exe)?$/i.test(basename(path))) {
    const names = process.platform === 'win32' ? ['freecadcmd.exe', 'FreeCADCmd.exe'] : ['freecadcmd', 'FreeCADCmd']
    return names.map((name) => join(dirname(path), name))
  }
  return [path]
}

const MISSING: Record<ToolId, string> = {
  freecad: 'This needs FreeCAD, a free program. Install it, or pick it in Settings if you have it already.',
  blender: 'This needs Blender, a free program. Install it, or pick it in Settings if you have it already.',
  orcaslicer: 'This needs OrcaSlicer, a free program. Install it, or pick it in Settings if you have it already.'
}

export async function createToolbox(file: JsonFile, run: Runner, checkSlicer: (path: string) => Promise<string>, places = usualPlaces): Promise<Toolbox> {
  const saved = await file.read()
  const chosen = new Map<ToolId, string>()
  for (const tool of TOOLS) {
    const path = isRecord(saved) ? saved[tool] : null
    if (typeof path === 'string' && path) chosen.set(tool, path)
  }
  const known = new Map<ToolId, Promise<ToolStatus>>()

  const look = async (tool: ToolId): Promise<ToolStatus> => {
    const own = chosen.get(tool)
    const answer = (state: ToolStatus['state'], path = '', version = ''): ToolStatus => ({ id: tool, state, path, version, chosen: own !== undefined })
    let first = ''
    for (const path of own ? meant(tool, own) : [...new Set(await places(tool))]) {
      if (!(await isProgram(path))) continue
      const test =
        tool === 'orcaslicer'
          ? checkSlicer(path)
          : run(
              { tool, command: path, data: tool === 'freecad' ? { task: 'check' } : { do: 'check', meshes: 0 }, seconds: 60 },
              ({ result }) => (typeof result['version'] === 'string' ? result['version'].slice(0, 40) : '')
            )
      const version = await test.catch((error: unknown) => {
        if (error instanceof WorkError) return null
        throw error
      })
      if (version !== null) return answer('ready', path, version)
      first ||= path
    }
    return first ? answer('broken', first) : own ? answer('broken', own) : answer('missing')
  }
  const statusOf = (tool: ToolId): Promise<ToolStatus> => {
    const before = known.get(tool)
    if (before) return before
    const next = look(tool)
    known.set(tool, next)
    next.catch(() => known.delete(tool))
    return next
  }
  const status = (fresh = false): Promise<ToolStatus[]> => {
    if (fresh) known.clear()
    return Promise.all(TOOLS.map(statusOf))
  }

  return {
    status,
    async choose(tool, path) {
      if (path) chosen.set(tool, path)
      else chosen.delete(tool)
      known.delete(tool)
      await file.write(Object.fromEntries(chosen))
      return status()
    },
    async command(tool) {
      const { state, path } = await statusOf(tool)
      if (state === 'ready') return path
      // It may have been installed since JAY last looked.
      known.delete(tool)
      if (state === 'missing') throw new WorkError(MISSING[tool])
      throw new WorkError(`${TOOL_INFO[tool].name} is there, but a test job failed. Check it in Settings.`)
    }
  }
}
