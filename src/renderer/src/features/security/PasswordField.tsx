import { useId } from 'react'
import { PASSWORD } from '@shared/security'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  /** Why it can't be used yet, or how to choose one. */
  hint?: string
  autoFocus?: boolean
}

export function PasswordField({ label, value, onChange, hint, autoFocus }: Props): React.JSX.Element {
  const hintId = useId()
  return (
    <div>
      <label className="block">
        {label}
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          maxLength={PASSWORD.max * 2}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.value)}
          className="field mt-1.5"
        />
      </label>
      {/* Outside the label, so a screen reader reads it as help and not as the name. */}
      {hint && (
        <p id={hintId} className="mt-1 text-sm text-mute">
          {hint}
        </p>
      )}
    </div>
  )
}
