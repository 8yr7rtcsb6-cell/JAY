import { useEffect, useState } from 'react'
import type { Vec3 } from '@shared/scene'

interface NumberFieldProps {
  label: string
  value: number
  min?: number
  onCommit: (value: number) => void
}

const tidy = (value: number): string => String(Math.round(value * 100) / 100)

/** Applies on Enter or when leaving the field, so one edit is one undo step. */
export function NumberField({ label, value, min, onCommit }: NumberFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(tidy(value))
  useEffect(() => setDraft(tidy(value)), [value])

  const commit = (): void => {
    const next = Number(draft)
    const valid = draft.trim() !== '' && Number.isFinite(next) && next >= (min ?? -Infinity)
    if (!valid) setDraft(tidy(value))
    else if (tidy(next) !== tidy(value)) onCommit(next)
  }

  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={commit}
      onKeyDown={(event) => event.key === 'Enter' && commit()}
      className="field px-1.5! py-1! text-center text-sm tabular-nums"
    />
  )
}

const AXES = ['X', 'Y', 'Z'] as const

interface VectorFieldProps {
  label: string
  unit: string
  value: Vec3
  /** What one stored unit is in the unit people see, per axis. */
  factor: Vec3
  min?: number
  onCommit: (value: Vec3, axis: number) => void
}

export function VectorField({ label, unit, value, factor, min, onCommit }: VectorFieldProps): React.JSX.Element {
  return (
    <fieldset>
      <legend className="mb-1 text-sm text-mute">
        {label} ({unit})
      </legend>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map((axis, index) => (
          <NumberField
            key={axis}
            label={`${label} ${axis}`}
            value={(value[index] ?? 0) * (factor[index] ?? 1)}
            min={min}
            onCommit={(entry) => {
              const next: Vec3 = [...value]
              next[index] = entry / (factor[index] ?? 1)
              onCommit(next, index)
            }}
          />
        ))}
      </div>
    </fieldset>
  )
}
