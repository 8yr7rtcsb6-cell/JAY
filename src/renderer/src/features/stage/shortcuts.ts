import { useEffect } from 'react'
import { readKeys, type ShortcutId } from '@shared/shortcuts'
import { shortcutOf } from '@/lib/keys'
import { useGrab, type HandPath } from '@/stores/grab'
import { useSystem } from '@/stores/system'
import { useStudio, type Tool } from '@/stores/studio'

const TOOLS: Partial<Record<ShortcutId, Tool>> = { select: 'select', translate: 'translate', rotate: 'rotate', scale: 'scale' }

/** Pressing the same key again unlocks the axis. */
const AXES: Partial<Record<ShortcutId, HandPath>> = { 'lock:x': 'x', 'lock:y': 'y', 'lock:z': 'z' }

/** Other keys people know for the same thing, as long as they mean nothing else. */
const HABITS: Record<string, ShortcutId> = { Backspace: 'delete', 'Mod+Y': 'redo' }

/** Fields use the same keys for their own text and values. */
const usesKeys = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement

function handleShortcut(event: KeyboardEvent, editable: boolean, frame: () => void): void {
  const studio = useStudio.getState()
  if (event.key === 'Escape') {
    // The browser leaves full screen with this key, so it has to get it too.
    if (editable && !document.fullscreenElement) studio.select(null)
    return
  }
  const shortcut = shortcutOf(event) ?? HABITS[readKeys(event) ?? '']
  if (!shortcut) return
  const [tool, axis] = [TOOLS[shortcut], AXES[shortcut]]
  if (shortcut === 'frame') frame()
  else if (!editable) return
  else if (tool) studio.setTool(tool)
  else if (axis && useSystem.getState().settings.hands.control) {
    const { path, setPath } = useGrab.getState()
    setPath(path === axis ? 'upright' : axis)
  } else if (shortcut === 'undo') studio.undo()
  else if (shortcut === 'redo') studio.redo()
  else if (shortcut === 'duplicate') studio.duplicate()
  else if (shortcut === 'group') studio.group()
  else if (shortcut === 'ungroup') studio.ungroup()
  else if (shortcut === 'selectAll') studio.selectAll()
  else if (shortcut === 'delete') studio.remove()
  else return
  event.preventDefault()
}

/**
 * Works anywhere on the stage, and also when nothing has the focus. That happens when a focused
 * button goes away, for example the row of an object that was just deleted.
 */
export function useShortcuts(
  stageRef: React.RefObject<HTMLElement | null>,
  { active, editable, frame }: { active: boolean; editable: boolean; frame: () => void }
): void {
  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent): void => {
      const { target } = event
      const onStage = target instanceof Node && stageRef.current?.contains(target)
      if ((onStage || target === document.body) && !usesKeys(target)) {
        handleShortcut(event, editable, frame)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [stageRef, active, editable, frame])
}
