/**
 * Every key that can be changed. A combination is written as `Mod+Alt+Shift+Key`, in that order,
 * where Mod is Ctrl, or Cmd on a Mac.
 */
export const SHORTCUTS = [
  { id: 'go:dashboard', group: 'Sections', label: 'Dashboard', keys: 'Mod+1' },
  { id: 'go:vision', group: 'Sections', label: 'Vision', keys: 'Mod+2' },
  { id: 'go:studio', group: 'Sections', label: 'Studio', keys: 'Mod+3' },
  { id: 'go:cad', group: 'Sections', label: 'CAD', keys: 'Mod+E' },
  { id: 'go:physics', group: 'Sections', label: 'Physics', keys: 'Mod+P' },
  { id: 'go:imagine', group: 'Sections', label: 'Imagine', keys: 'Mod+U' },
  { id: 'go:council', group: 'Sections', label: 'Council', keys: 'Mod+4' },
  { id: 'go:forge', group: 'Sections', label: 'Forge', keys: 'Mod+5' },
  { id: 'go:projects', group: 'Sections', label: 'Projects', keys: 'Mod+6' },
  { id: 'go:assets', group: 'Sections', label: 'Assets', keys: 'Mod+7' },
  { id: 'go:computer', group: 'Sections', label: 'Computer', keys: 'Mod+K' },
  { id: 'go:skills', group: 'Sections', label: 'Skills', keys: 'Mod+I' },
  { id: 'go:memory', group: 'Sections', label: 'Memory', keys: 'Mod+8' },
  { id: 'go:connections', group: 'Sections', label: 'Connections', keys: 'Mod+9' },
  { id: 'go:settings', group: 'Sections', label: 'Settings', keys: 'Mod+0' },
  { id: 'summon', group: 'Anywhere', label: 'Bring JAY to the front', keys: 'Alt+Shift+J' },
  { id: 'mute', group: 'Anywhere', label: 'Mute the microphone', keys: 'Mod+Shift+M' },
  { id: 'select', group: '3D workspace', label: 'Select', keys: 'V' },
  { id: 'translate', group: '3D workspace', label: 'Move', keys: 'G' },
  { id: 'rotate', group: '3D workspace', label: 'Rotate', keys: 'R' },
  { id: 'scale', group: '3D workspace', label: 'Resize', keys: 'S' },
  { id: 'frame', group: '3D workspace', label: 'Fit in view', keys: 'F' },
  { id: 'delete', group: '3D workspace', label: 'Delete', keys: 'Delete' },
  { id: 'duplicate', group: '3D workspace', label: 'Duplicate', keys: 'Mod+D' },
  { id: 'group', group: '3D workspace', label: 'Group', keys: 'Mod+G' },
  { id: 'ungroup', group: '3D workspace', label: 'Ungroup', keys: 'Mod+Shift+G' },
  { id: 'selectAll', group: '3D workspace', label: 'Select everything', keys: 'Mod+A' },
  { id: 'undo', group: '3D workspace', label: 'Undo, also in CAD', keys: 'Mod+Z' },
  { id: 'redo', group: '3D workspace', label: 'Redo, also in CAD', keys: 'Mod+Shift+Z' },
  { id: 'lock:x', group: '3D workspace', label: 'Hands: only along X', keys: 'X' },
  { id: 'lock:y', group: '3D workspace', label: 'Hands: only along Y', keys: 'Y' },
  { id: 'lock:z', group: '3D workspace', label: 'Hands: only along Z', keys: 'Z' },
  { id: 'play', group: 'Physics', label: 'Play and pause', keys: 'Space' },
  { id: 'stepBack', group: 'Physics', label: 'One picture back', keys: ',' },
  { id: 'stepOn', group: 'Physics', label: 'One picture on', keys: '.' },
  { id: 'toStart', group: 'Physics', label: 'To the start', keys: 'Home' },
  { id: 'toEnd', group: 'Physics', label: 'To the end', keys: 'End' }
] as const

export type Shortcut = (typeof SHORTCUTS)[number]
export type ShortcutId = Shortcut['id']
/** Only what the user changed. Empty means switched off. */
export type ShortcutChanges = Partial<Record<ShortcutId, string>>

const NAMED = ['Space', 'Delete', 'Backspace', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const PATTERN = new RegExp(`^(Mod\\+)?(Alt\\+)?(Shift\\+)?([A-Z0-9]|F[1-9]|F1[0-2]|${NAMED.join('|')}|[,.;'\\-=/\\\\\\[\\]\`])$`)

/** Editing text, reloading and closing need these, so they can't be given away. */
const TAKEN = ['Mod+C', 'Mod+V', 'Mod+X', 'Mod+Q', 'Mod+W', 'Mod+R', 'Mod+Shift+R', 'Alt+F4']

interface KeyPress {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

function keyName({ key, code, altKey, shiftKey }: KeyPress): string {
  if (key === ' ') return 'Space'
  if (key.length !== 1) return key
  const upper = key.toUpperCase()
  if (/^[A-Z0-9]$/.test(upper)) return upper
  // With Shift or Alt a key often writes something else, and French keyboards need Shift for digits.
  const place = /^(?:Digit|Key)(.)$/.exec(code)?.[1]
  return place && (altKey || shiftKey || code.startsWith('Digit')) ? place : key
}

/** The combination that is held down. Null when it can't be a shortcut, such as Shift alone. */
export function readKeys(event: KeyPress): string | null {
  const keys = `${event.ctrlKey || event.metaKey ? 'Mod+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${keyName(event)}`
  return PATTERN.test(keys) ? keys : null
}

export const keysOf = (id: ShortcutId, changes: ShortcutChanges): string => changes[id] ?? SHORTCUTS.find((entry) => entry.id === id)?.keys ?? ''

/** What the combination does, or null. */
export const shortcutFor = (keys: string | null, changes: ShortcutChanges): ShortcutId | null =>
  keys ? (SHORTCUTS.find(({ id }) => keysOf(id, changes) === keys)?.id ?? null) : null

/** Why the combination can't be used for this, or null when it can. */
export function whyNotKeys(id: ShortcutId, keys: string, changes: ShortcutChanges): string | null {
  const entry = SHORTCUTS.find((shortcut) => shortcut.id === id)
  if (!entry || !PATTERN.test(keys)) return 'That combination can’t be used.'
  if (TAKEN.includes(keys)) return 'Your system or text fields need this one.'
  const worksWhileTyping = entry.group === 'Sections' || entry.group === 'Anywhere'
  if (worksWhileTyping && !/^(Mod|Alt)\+/.test(keys)) return 'Add Ctrl, Cmd or Alt, because this also works while you type.'
  const other = SHORTCUTS.find((shortcut) => shortcut.id !== id && keysOf(shortcut.id, changes) === keys)
  return other ? `Already used for “${other.label}”.` : null
}

/** Saved changes, without whatever isn't allowed or is used twice. */
export function cleanShortcuts(value: Record<string, unknown>): ShortcutChanges {
  const changes: ShortcutChanges = {}
  for (const { id, keys: usual } of SHORTCUTS) {
    const keys = value[id]
    if (typeof keys === 'string' && keys !== usual && (keys === '' || PATTERN.test(keys))) changes[id] = keys
  }
  for (const { id } of SHORTCUTS) {
    const keys = changes[id]
    if (keys && whyNotKeys(id, keys, changes)) delete changes[id]
  }
  return changes
}

/** For the operating system, which wants its own names. */
export const toAccelerator = (keys: string): string => keys.replace('Mod', 'CommandOrControl').replace(/Arrow(\w+)$/, '$1')

const SYMBOLS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

export function showKeys(keys: string, mac: boolean): string {
  if (!keys) return 'Off'
  return keys
    .split('+')
    .map((part) => (part === 'Mod' ? (mac ? '⌘' : 'Ctrl') : part === 'Alt' && mac ? '⌥' : part === 'Shift' && mac ? '⇧' : (SYMBOLS[part] ?? part)))
    .join(mac ? '' : '+')
}
