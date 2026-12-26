import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { ComputerError } from './error'
import type { SavedApp } from './store'

/** Programs that carry out what is typed, or change the system itself. JAY never opens these. */
const NEVER = /\b(?:terminal|terminator|console|konsole|xterm|uxterm|iterm\d?|kitty|alacritty|wezterm|ghostty|warp|tilix|guake|yakuake|hyper|powershell|command prompt|cmd|bash|zsh|git bash|script editor|automator|registry editor|regedit|task scheduler|run dialog|root|recovery|disk utility|disk management|gparted|uninstall\w*|remove)\b/i

export interface FoundApp extends SavedApp {}
export interface Apps {
  /** Everything installed that JAY may offer. */
  installed: () => Promise<FoundApp[]>
  /** Starts it without any instructions, as a click on its icon would. */
  launch: (app: SavedApp) => Promise<void>
}

const idOf = (entry: string): string => createHash('sha256').update(entry).digest('hex').slice(0, 24)
const plain = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Every file below a folder that ends in one of these. Start menus are nested, but never deeply. */
async function filesBelow(folder: string, ending: string, depth = 3): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(entries.map(async (entry) => {
    const path = join(folder, entry.name)
    if (extname(entry.name).toLowerCase() === ending) return [path]
    return entry.isDirectory() && depth > 0 ? filesBelow(path, ending, depth - 1) : []
  }))
  return found.flat()
}

interface DesktopEntry {
  name: string
  command: string[]
}

/** Splits the Exec line by the rules of freedesktop.org. No shell ever sees it. */
export function splitExec(exec: string): string[] {
  const parts: string[] = []
  for (const [, quoted, bare] of exec.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) {
    parts.push(quoted === undefined ? (bare ?? '') : quoted.replace(/\\(["`$\\])/g, '$1'))
  }
  // %f, %U and so on stand for files, and JAY never gives an app any.
  return parts.filter((part) => !/^%[a-zA-Z]$/.test(part)).map((part) => part.replace(/%%/g, '%')).filter((part) => !/^@@u?$/.test(part))
}

export function readDesktopEntry(text: string): DesktopEntry | null {
  const section = /^\[Desktop Entry\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text)?.[1]
  if (!section) return null
  const value = (key: string): string => new RegExp(`^${key}[ \\t]*=[ \\t]*(.*)$`, 'm').exec(section)?.[1]?.trim() ?? ''
  const name = value('Name')
  const command = splitExec(value('Exec').replace(/\\\\/g, '\\'))
  if (value('Type') !== 'Application' || !name || command.length === 0) return null
  if (value('NoDisplay') === 'true' || value('Hidden') === 'true' || value('Terminal') === 'true') return null
  if (/TerminalEmulator/.test(value('Categories')) || isBarred(command)) return null
  return { name, command }
}

const SHELL = /^(?:(?:ba|da|z|fi|k|c|tc)?sh|env|python[\d.]*|perl|ruby|node|sudo|pkexec|su|xterm|x-terminal-emulator|gnome-terminal|konsole|osascript|busybox)$/
/** An entry that hands its line to a shell could do anything, whatever its name says. */
const isBarred = (command: string[]): boolean => SHELL.test(basename(command[0] ?? ''))

/** What the apps get to see. JAY's own switches would change how other Electron apps start. */
function environment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|NODE_|CHROME_|npm_)/i.test(key)))
}

const start = (command: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', shell: false, cwd: homedir(), env: environment() })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

interface System {
  platform: NodeJS.Platform
  /** Opens a shortcut the way Windows does. Returns what went wrong, or nothing. */
  openShortcut: (path: string) => Promise<string>
}

function placesOf(platform: NodeJS.Platform): { folders: string[]; ending: string } {
  const home = homedir()
  if (platform === 'darwin') return { folders: ['/Applications', '/System/Applications', join(home, 'Applications')], ending: '.app' }
  if (platform === 'win32') {
    const roots = [process.env['ProgramData'], process.env['APPDATA']].filter((entry) => entry !== undefined)
    return { folders: roots.map((root) => join(root, 'Microsoft', 'Windows', 'Start Menu', 'Programs')), ending: '.lnk' }
  }
  const data = [process.env['XDG_DATA_HOME'] || join(home, '.local', 'share'), ...(process.env['XDG_DATA_DIRS'] || '/usr/local/share:/usr/share').split(':'), '/var/lib/flatpak/exports/share', join(home, '.local', 'share', 'flatpak', 'exports', 'share')]
  return { folders: [...new Set([...data.filter(Boolean).map((root) => join(root, 'applications')), '/var/lib/snapd/desktop/applications'])], ending: '.desktop' }
}

export function createApps({ platform, openShortcut }: System, places = placesOf(platform)): Apps {
  return {
    async installed() {
      const entries = (await Promise.all(places.folders.map((folder) => filesBelow(folder, places.ending)))).flat()
      const apps = await Promise.all(entries.map(async (entry): Promise<FoundApp | null> => {
        const name = places.ending === '.desktop' ? readDesktopEntry(await readFile(entry, 'utf8').catch(() => ''))?.name : basename(entry, extname(entry))
        return name && !NEVER.test(name) ? { id: idOf(entry), name, entry } : null
      }))
      const unique = new Map<string, FoundApp>()
      // The user's own entry comes first and hides the system's, as it does in menus.
      for (const app of apps) if (app && !unique.has(plain(app.name))) unique.set(plain(app.name), app)
      return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name))
    },
    async launch({ name, entry }) {
      await access(entry).catch(() => {
        throw new ComputerError(`${name} isn’t installed any more.`)
      })
      if (NEVER.test(name)) throw new ComputerError('JAY doesn’t open programs that carry out commands.')
      if (extname(entry).toLowerCase() !== places.ending) throw new ComputerError(`JAY can’t open ${name}.`)
      if (platform === 'darwin') return start('/usr/bin/open', ['-a', entry])
      if (platform === 'win32') {
        const problem = await openShortcut(entry)
        if (problem) throw new ComputerError(`Windows couldn’t open ${name}. ${problem}`)
        return
      }
      // Read again right now, so what was approved is what starts.
      const [command, ...args] = readDesktopEntry(await readFile(entry, 'utf8'))?.command ?? []
      if (!command) throw new ComputerError(`JAY can’t open ${name}, because its entry has changed.`)
      await start(command, args).catch((error: NodeJS.ErrnoException) => {
        throw error.code === 'ENOENT' ? new ComputerError(`${name} isn’t installed any more.`) : error
      })
    }
  }
}

/** Finds an app by what people call it. "Chrome" is "Google Chrome". */
export function appNamed<T extends { name: string }>(apps: T[], spoken: string): T[] {
  const wanted = plain(spoken)
  if (!wanted) return []
  const exact = apps.filter(({ name }) => plain(name) === wanted)
  if (exact.length > 0) return exact.slice(0, 1)
  const partly = apps.filter(({ name }) => ` ${plain(name)} `.includes(` ${wanted} `))
  if (partly.length > 0) return partly
  const joined = wanted.replaceAll(' ', '')
  return joined.length > 3 ? apps.filter(({ name }) => plain(name).replaceAll(' ', '') === joined) : []
}
