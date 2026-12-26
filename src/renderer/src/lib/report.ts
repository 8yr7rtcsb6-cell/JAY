import type { WindowReport } from '@shared/ultron'

const MOST_PER_MINUTE = 10
let recent: number[] = []

/** Tells ULTRON that something in the window broke. The main process takes out anything private. */
export function reportFault(kind: WindowReport['kind'], error: unknown, extra = ''): void {
  const now = Date.now()
  recent = recent.filter((at) => now - at < 60_000)
  if (recent.length >= MOST_PER_MINUTE) return
  recent.push(now)
  const isError = error instanceof Error
  window.jay.ultron.fault({ kind, message: `${extra}${isError ? `${error.name}: ${error.message}` : typeof error === 'string' ? error : 'An error without any text'}`.slice(0, 2000), stack: (isError ? (error.stack ?? '') : '').slice(0, 8000) })
}

/** Hears everything in the window that nobody else caught, and what JAY itself says it couldn't do. */
export function watchFaults(): void {
  window.addEventListener('error', ({ error, message }) => {
    // Chromium says this when a layout took two rounds. Nothing is broken then.
    if (!message.startsWith('ResizeObserver loop')) reportFault('window', error ?? message)
  })
  window.addEventListener('unhandledrejection', ({ reason }) => reportFault('window', reason))
  const write = console.error
  console.error = (...parts: unknown[]) => {
    write.apply(console, parts)
    const [first, second] = parts
    if (typeof first === 'string' && first.startsWith('Could not') && second instanceof Error) reportFault('window', second, `${first}: `)
  }
}
