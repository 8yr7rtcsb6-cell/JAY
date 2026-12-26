import { useEffect, useState } from 'react'
import { formatMoney, parseMoney } from '@/lib/money'

interface Props {
  label: string
  /** US dollars used this month. */
  spent: number
  limit: number | null
  onChange: (limit: number | null) => void
}

const toText = (limit: number | null): string => (limit === null ? '' : String(limit))

/** A monthly limit with a bar that shows how much of it is used. */
export function LimitField({ label, spent, limit, onChange }: Props): React.JSX.Element {
  const [draft, setDraft] = useState(toText(limit))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => setDraft(toText(limit)), [limit])

  const save = (): void => {
    const next = draft.trim() === '' ? null : parseMoney(draft)
    setInvalid(next === undefined)
    if (next === undefined) return
    setDraft(toText(next))
    if (next !== limit) onChange(next)
  }

  const share = limit === null ? 0 : limit === 0 ? 1 : Math.min(1, spent / limit)
  const nearlyUsed = limit !== null && share >= 0.8

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <span>
          {formatMoney(spent)} <span className="text-mute">used this month</span>
        </span>
        <label className="flex items-center gap-2 text-mute">
          {label}
          <span className="relative">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center">
              $
            </span>
            <input
              value={draft}
              inputMode="decimal"
              placeholder="None"
              aria-invalid={invalid}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={save}
              onKeyDown={(event) => event.key === 'Enter' && save()}
              className="field w-28! py-1! pl-7! text-ink"
            />
          </span>
        </label>
      </div>
      {limit !== null && (
        <div
          role="meter"
          aria-label={`${label} used`}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(spent, limit)}
          aria-valuetext={`${formatMoney(spent)} of ${formatMoney(limit)}`}
          className="mt-2 h-1 overflow-hidden rounded-full bg-raised"
        >
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${nearlyUsed ? 'bg-amber' : 'bg-cyan'}`}
            style={{ width: `${share * 100}%` }}
          />
        </div>
      )}
      {invalid && <p className="mt-1.5 text-sm text-amber">Enter an amount such as 10, or leave it empty for no limit.</p>}
    </div>
  )
}
