const DAY_MS = 24 * 60 * 60 * 1000

/** Time for today, date for anything older. */
export function formatWhen(timestamp: number): string {
  const date = new Date(timestamp)
  const today = new Date()
  if (Date.now() - timestamp < DAY_MS && date.getDate() === today.getDate()) return date.toLocaleTimeString(undefined, { timeStyle: 'short' })
  return date.toLocaleDateString(undefined, date.getFullYear() === today.getFullYear() ? { day: 'numeric', month: 'short' } : { dateStyle: 'medium' })
}

/** How long a job takes. Short ones to the second. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`
  return seconds < 600 ? `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s` : formatUptime(seconds)
}

export function formatUptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}
