import { useId, useState } from 'react'
import { PASSWORD } from '@shared/security'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  /** Why it can't be used yet, or how to choose one. */
  hint?: string
  autoFocus?: boolean
  /** For the browser's own password manager, on the web page. */
  autoComplete?: 'off' | 'current-password' | 'new-password'
}

export function PasswordField({ label, value, onChange, hint, autoFocus, autoComplete = 'off' }: Props): React.JSX.Element {
  const id = useId()
  const hintId = `${id}-hint`
  const [isShown, setShown] = useState(false)
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="relative mt-1.5">
        <input
          id={id}
          type={isShown ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          maxLength={PASSWORD.max * 2}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.value)}
          className="field pr-16"
        />
        <button type="button" aria-label={`${isShown ? 'Hide' : 'Show'}: ${label}`} aria-pressed={isShown} onClick={() => setShown(!isShown)} className="absolute inset-y-0 right-0 rounded-r-lg px-3 text-sm text-mute transition hover:text-ink">
          {isShown ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && (
        <p id={hintId} className="mt-1 text-sm text-mute">
          {hint}
        </p>
      )}
    </div>
  )
}
