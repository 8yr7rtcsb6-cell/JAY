import { useEffect, useState } from 'react'

interface Props extends React.ComponentProps<'button'> {
  primary?: boolean
}

export function Button({ primary, className = '', ...rest }: Props): React.JSX.Element {
  const look = primary
    ? 'bg-cyan font-medium text-abyss hover:bg-ink'
    : 'bg-raised text-ink hover:bg-line'
  return (
    <button
      type="button"
      className={`rounded-lg px-3.5 py-2 transition active:scale-97 disabled:pointer-events-none disabled:opacity-40 ${look} ${className}`}
      {...rest}
    />
  )
}

interface ConfirmProps {
  label: string
  /** Names the thing, for screen readers. */
  target: string
  onConfirm: () => void
}

/** For anything that can't be undone: the first click asks, the second one acts. */
export function ConfirmButton({ label, target, onConfirm }: ConfirmProps): React.JSX.Element {
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(timer)
  }, [armed])

  return (
    <button
      type="button"
      aria-label={`${armed ? 'Confirm: ' : ''}${label} ${target}`}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      onBlur={() => setArmed(false)}
      className={`shrink-0 rounded-lg px-3 py-1.5 text-sm transition ${
        armed ? 'bg-amber text-abyss' : 'text-mute hover:bg-raised hover:text-ink'
      }`}
    >
      {armed ? `${label}?` : label}
    </button>
  )
}
