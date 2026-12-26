interface Props {
  label: string
  hint?: string
  value: number
  min?: number
  max?: number
  step?: number
  show: (value: number) => string
  onChange: (value: number) => void
}

export function Slider({ label, hint, value, min = 0, max = 1, step = 0.05, show, onChange }: Props): React.JSX.Element {
  return (
    <label className="block">
      <span className="flex justify-between gap-3">
        {label} <span className="text-mute tabular-nums">{show(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={show(value)}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        className="mt-2 w-full accent-cyan"
      />
      {hint && <span className="block text-sm text-mute">{hint}</span>}
    </label>
  )
}
