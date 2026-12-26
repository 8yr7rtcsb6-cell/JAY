const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** How often JAY keeps a version while somebody works. */
export const VERSION_EVERY_MS = 5 * MINUTE

/** Whether the state about to be replaced deserves a place in the history. */
export function isWorthKeeping(before: { count: number; print: string }, nextCount: number, last: { kept: number; print: string } | null, now: number): boolean {
  if (last?.print === before.print) return false
  // An empty start is nothing to go back to.
  if (!last && before.count === 0) return false
  // Losing half of it at once is when people want to go back.
  if (before.count >= 3 && nextCount <= before.count / 2) return true
  return !last || now - last.kept >= VERSION_EVERY_MS
}

/** Everything from the last day, one per hour for a week, one per day for a month, then one per week. */
const slotOf = (age: number, kept: number): string => {
  if (age < DAY) return `each ${kept}`
  if (age < 7 * DAY) return `hour ${Math.floor(kept / HOUR)}`
  return age < 30 * DAY ? `day ${Math.floor(kept / DAY)}` : `week ${Math.floor(kept / (7 * DAY))}`
}
const MOST_AUTOMATIC = 100

/** Versions to let go of. Those the user named are never among them. */
export function surplus(versions: { n: number; kept: number; label: string | null }[], now: number): number[] {
  const slots = new Set<string>()
  const gone: number[] = []
  for (const { n, kept, label } of versions.toSorted((a, b) => b.kept - a.kept || b.n - a.n)) {
    if (label !== null) continue
    const slot = slotOf(now - kept, kept)
    if ((slots.has(slot) && !slot.startsWith('each')) || slots.size >= MOST_AUTOMATIC) gone.push(n)
    else slots.add(slots.has(slot) ? `${slot} ${n}` : slot)
  }
  return gone
}

/** Automatic backups to delete: seven days and four weeks stay. Those the user made are never touched. */
export function oldBackups(automatic: { name: string; at: number }[], now: number): string[] {
  const slots = new Set<string>()
  return automatic
    .toSorted((a, b) => b.at - a.at)
    .filter(({ at }) => {
      const day = Math.floor(at / DAY)
      const slot = now - at < 7 * DAY ? `day ${day}` : now - at < 35 * DAY ? `week ${Math.floor(day / 7)}` : ''
      if (!slot || slots.has(slot)) return true
      slots.add(slot)
      return false
    })
    .map(({ name }) => name)
}
