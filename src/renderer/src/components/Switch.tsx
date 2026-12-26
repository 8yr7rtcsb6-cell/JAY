interface Props {
  label: string
  hint?: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export function Switch({ label, hint, checked, onChange }: Props): React.JSX.Element {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 size-4 shrink-0 accent-cyan"
      />
      <span>
        {label}
        {hint && <span className="block text-sm text-mute">{hint}</span>}
      </span>
    </label>
  )
}
