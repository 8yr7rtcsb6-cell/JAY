import { useEffect, useState } from 'react'
import { keysOf, readKeys, SHORTCUTS, whyNotKeys, type Shortcut, type ShortcutId } from '@shared/shortcuts'
import { Button } from '@/components/Button'
import { keyName } from '@/lib/keys'
import { useSystem } from '@/stores/system'
import { Group } from './fields'

const GROUPS = [...new Set(SHORTCUTS.map(({ group }) => group))]
const FIXED: Record<string, string> = {
  Anywhere: 'Esc stops an answer or ends the conversation. It can’t be changed.',
  '3D workspace': 'Backspace also deletes, and Ctrl+Y or Cmd+Y also redoes, unless you use them for something else.'
}
const LINK = 'rounded-lg px-2 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink'

/** Changes on top of what is saved right now. An empty text switches a shortcut off, null brings the usual keys back. */
function change(id: ShortcutId, keys: string | null): void {
  const { settings, updateSettings } = useSystem.getState()
  const { [id]: _, ...others } = settings.shortcuts
  void updateSettings({ shortcuts: keys === null ? others : { ...others, [id]: keys } })
}

function Row({ entry, recording, onRecord }: { entry: Shortcut; recording: boolean; onRecord: (on: boolean) => void }): React.JSX.Element {
  const changes = useSystem((state) => state.settings.shortcuts)
  const { id, label, keys: usual } = entry
  const keys = keysOf(id, changes)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!recording) return
    setProblem(null)
    // First in line, so the old meaning of the keys doesn't happen as well.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') return onRecord(false)
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') return onRecord(false)
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) return
      const next = readKeys(event)
      const why = next ? whyNotKeys(id, next, useSystem.getState().settings.shortcuts) : 'JAY can’t use that key.'
      if (why || !next) return setProblem(why)
      change(id, next)
      onRecord(false)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [recording, id, onRecord])

  return (
    <li className="py-1.5">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1">{label}</span>
        {id in changes && (
          <button type="button" aria-label={`Usual keys for ${label}`} disabled={whyNotKeys(id, usual, changes) !== null} title={whyNotKeys(id, usual, changes) ?? `Back to ${keyName(usual)}`} onClick={() => change(id, null)} className={`${LINK} disabled:pointer-events-none disabled:opacity-40`}>
            Reset
          </button>
        )}
        {keys && (
          <button type="button" aria-label={`Switch off the shortcut for ${label}`} onClick={() => change(id, '')} className={LINK}>
            Off
          </button>
        )}
        <button
          type="button"
          aria-label={`Keys for ${label}: ${recording ? 'press them now' : keyName(keys)}`}
          onClick={() => onRecord(!recording)}
          onBlur={() => onRecord(false)}
          className={`min-w-28 rounded-lg border px-3 py-1 text-center text-sm transition ${recording ? 'border-cyan text-cyan' : 'border-line hover:bg-raised'} ${keys ? '' : 'text-mute'}`}
        >
          {recording ? 'Press keys' : keyName(keys)}
        </button>
      </div>
      {recording && problem && (
        <p role="alert" className="mt-1 text-right text-sm text-amber">
          {problem}
        </p>
      )}
    </li>
  )
}

export function ShortcutSettings(): React.JSX.Element {
  const changes = useSystem((state) => state.settings.shortcuts)
  const [recording, setRecording] = useState<ShortcutId | null>(null)
  const [taken, setTaken] = useState(false)
  useEffect(() => void window.jay.settings.summonTaken().then(setTaken), [changes])
  return (
    <>
      <p className="mb-6 text-mute">Click the keys of a shortcut, then press the new ones. Esc leaves it as it was.</p>
      {GROUPS.map((group) => (
        <Group key={group} title={group}>
          <ul>
            {SHORTCUTS.filter((entry) => entry.group === group).map((entry) => (
              <Row key={entry.id} entry={entry} recording={recording === entry.id} onRecord={(on) => setRecording(on ? entry.id : null)} />
            ))}
          </ul>
          {group === 'Anywhere' && taken && (
            <p role="alert" className="text-sm text-amber">
              Another program already uses {keyName(keysOf('summon', changes))}, so it doesn’t bring JAY to the front. Choose other keys.
            </p>
          )}
          {FIXED[group] && <p className="text-sm text-mute">{FIXED[group]}</p>}
        </Group>
      ))}
      <Button disabled={Object.keys(changes).length === 0} onClick={() => void useSystem.getState().updateSettings({ shortcuts: {} })}>
        Usual keys for everything
      </Button>
    </>
  )
}
