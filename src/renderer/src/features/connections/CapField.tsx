import { useEffect, useState } from 'react'
import { parseMoney } from '@/lib/money'

interface Props {
  label: string
  hint: string
  value: number | null
  /** US dollars instead of a whole number. */
  money?: boolean
  onChange: (value: number | null) => void
}

const toText = (value: number | null): string => (value === null ? '' : String(value))

/** Undefined when it isn't usable. */
function parse(text: string, money: boolean): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (money) return parseMoney(trimmed)
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : undefined
}

export function CapField({ label, hint, value, money = false, onChange }: Props): React.JSX.Element {
  const [draft, setDraft] = useState(toText(value))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => setDraft(toText(value)), [value])

  const save = (): void => {
    const next = parse(draft, money)
    setInvalid(next === undefined)
    if (next === undefined) return
    setDraft(toText(next))
    if (next !== value) onChange(next)
  }

  return (
    <label className="flex items-center justify-between gap-4">
      <span>
        {label}
        <span className={`block text-sm ${invalid ? 'text-amber' : 'text-mute'}`}>
          {invalid ? `Enter ${money ? 'an amount' : 'a whole number'}, or leave it empty for no limit.` : hint}
        </span>
      </span>
      <span className="relative shrink-0">
        {money && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-mute">
            $
          </span>
        )}
        <input
          aria-label={label}
          value={draft}
          inputMode={money ? 'decimal' : 'numeric'}
          placeholder="None"
          aria-invalid={invalid}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => event.key === 'Enter' && save()}
          className={`field w-28! py-1! ${money ? 'pl-7!' : ''}`}
        />
      </span>
    </label>
  )
}
