import { useEffect } from 'react'

/** Runs `task` now and then on an interval, skipping ticks while the window is hidden. */
export function usePolling(task: () => Promise<void>, intervalMs: number): void {
  useEffect(() => {
    const tick = (): void => {
      if (!document.hidden) void task()
    }
    tick()
    const timer = setInterval(tick, intervalMs)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [task, intervalMs])
}
