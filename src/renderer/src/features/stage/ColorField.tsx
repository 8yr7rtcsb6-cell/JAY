interface Props {
  label: string
  value: string
  onChange: (color: string) => void
}

/** Opens the system's colour picker. */
export function ColorField({ label, value, onChange }: Props): React.JSX.Element {
  return (
    <input
      type="color"
      aria-label={label}
      title={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-6 w-8 shrink-0 rounded-md border border-line bg-abyss p-0.5"
    />
  )
}
