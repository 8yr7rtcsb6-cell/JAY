import { useState } from 'react'
import { findProvider } from '@shared/providers'
import type { CloudUsage } from '@shared/types'
import { formatMoney, formatTokens } from '@/lib/money'

const monthName = (month: string): string =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

const replies = (count: number): string => (count === 1 ? '1 reply' : `${count} replies`)

interface Props {
  usage: CloudUsage[]
  currentMonth: string
}

export function UsageTable({ usage, currentMonth }: Props): React.JSX.Element {
  const [month, setMonth] = useState(currentMonth)
  const months = [...new Set([currentMonth, ...usage.map((row) => row.month)])].sort().reverse()
  const rows = usage.filter((row) => row.month === month).sort((a, b) => b.cost - a.cost)
  const sum = (field: 'requests' | 'cost' | 'unpriced' | 'estimated'): number =>
    rows.reduce((total, row) => total + row[field], 0)
  const unpriced = sum('unpriced')
  const estimated = sum('estimated')

  return (
    <section aria-label="Usage" className="border-t border-line py-6">
      <header className="mb-3 flex items-center justify-between gap-4">
        <h3 className="font-wide text-lg font-semibold">Usage</h3>
        <select
          aria-label="Month"
          value={month}
          onChange={(event) => setMonth(event.target.value)}
          className="field w-auto! py-1!"
        >
          {months.map((value) => (
            <option key={value} value={value}>
              {monthName(value)}
            </option>
          ))}
        </select>
      </header>
      {rows.length === 0 ? (
        <p className="text-mute">No paid replies in {monthName(month)}. Local models are free and aren’t counted.</p>
      ) : (
        <table className="w-full tabular-nums [&_td]:py-2 [&_td]:pl-4 [&_th]:py-1.5 [&_th]:pl-4 [&_th]:font-normal [&_tr>:first-child]:pl-0">
          <thead className="text-right text-sm text-mute">
            <tr>
              <th className="text-left">Model</th>
              <th>Replies</th>
              <th title="Tokens sent">Input</th>
              <th title="Tokens received, including hidden reasoning">Output</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-y border-line text-right">
            {rows.map((row) => (
              <tr key={`${row.provider} ${row.model}`}>
                <td className="text-left wrap-anywhere">
                  {row.model} <span className="text-sm text-mute">{findProvider(row.provider)?.name}</span>
                </td>
                <td>{row.requests}</td>
                <td>{formatTokens(row.inputTokens)}</td>
                <td>{formatTokens(row.outputTokens)}</td>
                <td className="whitespace-nowrap">
                  {row.unpriced === row.requests ? 'Unknown' : formatMoney(row.cost)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-right">
            <tr>
              <td className="text-left">Total</td>
              <td>{sum('requests')}</td>
              <td colSpan={2} />
              <td>{formatMoney(sum('cost'))}</td>
            </tr>
          </tfoot>
        </table>
      )}
      {unpriced > 0 && (
        <p className="mt-3 text-sm text-amber">
          {replies(unpriced)} had no known price and {unpriced === 1 ? 'is' : 'are'} missing
          from the cost.
        </p>
      )}
      {estimated > 0 && (
        <p className="mt-3 text-sm text-mute">
          Includes {replies(estimated)} that stopped early, so their size is an estimate.
        </p>
      )}
    </section>
  )
}
