import { useEffect, useRef } from 'react'

/** Scrolls something new to where the user looks. In a narrow window it appears far above the button they pressed. */
export function useInView<Element extends HTMLElement>(): React.RefObject<Element | null> {
  const ref = useRef<Element>(null)
  // It returns a promise, which React would take for a way to clean up.
  useEffect(() => void ref.current?.scrollIntoView({ block: 'start' }), [])
  return ref
}
