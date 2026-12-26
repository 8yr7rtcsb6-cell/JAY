import { useEffect, useRef, useState } from 'react'

interface Props {
  label: string
  value: string
  onSave: (value: string) => void
  /** After Enter, Escape or leaving the field. */
  onDone?: () => void
  autoFocus?: boolean
  className?: string
  maxLength?: number
}

/** A name to change in place. Enter saves, Escape goes back, and an empty one is never saved. */
export function NameField({ label, value, onSave, onDone, autoFocus, className = '', maxLength = 80 }: Props): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const cancelled = useRef(false)
  useEffect(() => setDraft(value), [value])
  return (
    <input
      autoFocus={autoFocus}
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft.trim()
        if (cancelled.current || !next) setDraft(value)
        else if (next !== value) onSave(next)
        cancelled.current = false
        onDone?.()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key !== 'Escape') return
        event.preventDefault()
        cancelled.current = true
        event.currentTarget.blur()
      }}
      className={`field ${className}`}
    />
  )
}
