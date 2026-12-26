import { useEffect, useState } from 'react'

/** Shows one element on the whole screen. Esc leaves it, which the browser handles itself. */
export function useFullscreen(ref: React.RefObject<HTMLElement | null>): [boolean, () => void] {
  const [active, setActive] = useState(false)
  useEffect(() => {
    const update = (): void => setActive(document.fullscreenElement !== null && document.fullscreenElement === ref.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [ref])
  const toggle = (): void => {
    const change = document.fullscreenElement ? document.exitFullscreen() : ref.current?.requestFullscreen()
    // Refused only when the window is closing or already switching.
    change?.catch(() => undefined)
  }
  return [active, toggle]
}
