import { keysOf, readKeys, shortcutFor, showKeys, type ShortcutId } from '@shared/shortcuts'
import { useSystem } from '@/stores/system'

const isMac = (): boolean => window.jay.platform === 'darwin'

/** What these keys do, by the user's own list. */
export const shortcutOf = (event: KeyboardEvent): ShortcutId | null => shortcutFor(readKeys(event), useSystem.getState().settings.shortcuts)

/** Puts the keys behind a label, as in “Move (G)”. Nothing when the shortcut is off. */
export function useKeyLabels(): (label: string, id: ShortcutId) => string {
  const changes = useSystem((state) => state.settings.shortcuts)
  return (label, id) => {
    const keys = keysOf(id, changes)
    return keys ? `${label} (${showKeys(keys, isMac())})` : label
  }
}

export const keyName = (keys: string): string => showKeys(keys, isMac())
