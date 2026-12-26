const DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function formatMoney(amount: number): string {
  return amount > 0 && amount < 0.01 ? 'under $0.01' : DOLLARS.format(amount)
}

/** Prices can be fractions of a cent, so they keep every digit that matters. */
export const formatPrice = (amount: number): string =>
  `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 4
  })}`

const TOKENS = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export const formatTokens = (count: number): string => TOKENS.format(count)

/** Reads what someone types, such as `$5` or `2,50`. Undefined when it isn't an amount. */
export function parseMoney(text: string): number | undefined {
  const cleaned = text.trim().replace(/^\$\s*/, '').replace(/^(\d+),(\d{1,2})$/, '$1.$2')
  return /^\d{1,6}(\.\d+)?$/.test(cleaned) ? Number(cleaned) : undefined
}
