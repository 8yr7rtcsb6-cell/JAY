/** One line of a panel: what it is, the field, and its unit. */
export function Labelled({ label, unit, children }: { label: string; unit?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="min-w-0 flex-1 text-mute">{label}</span>
      <span className="w-20 shrink-0">{children}</span>
      {unit !== undefined && <span className="w-9 shrink-0 text-mute">{unit}</span>}
    </div>
  )
}

interface PickProps<T extends string> {
  label: string
  value: T
  options: readonly { id: T; label: string }[]
  onChange: (value: T) => void
}

export function Pick<T extends string>({ label, value, options, onChange }: PickProps<T>): React.JSX.Element {
  return (
    <label className="flex items-center gap-2 text-sm text-mute">
      <span className="shrink-0">{label}</span>
      <select
        value={value}
        onChange={(event) => {
          const picked = options.find(({ id }) => id === event.target.value)
          if (picked) onChange(picked.id)
        }}
        className="field min-w-0 flex-1 py-1! text-ink"
      >
        {options.map(({ id, label: name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
