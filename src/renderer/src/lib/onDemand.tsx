import { useEffect, useState } from 'react'

interface OnDemand<Props extends object> {
  View: React.ComponentType<Props>
  /** Reads the code without showing anything, so opening it later is instant. */
  prepare: () => Promise<void>
}

/**
 * A part of the interface whose code is read when it is first shown. React's own `lazy` holds new
 * content back for 300 milliseconds, which is ten times longer than reading a section takes.
 */
export function onDemand<Props extends object>(load: () => Promise<React.ComponentType<Props>>): OnDemand<Props> {
  let Loaded: React.ComponentType<Props> | null = null
  const prepare = async (): Promise<void> => {
    Loaded ??= await load()
  }
  function View(props: Props): React.JSX.Element | null {
    const [, setReady] = useState(Loaded !== null)
    useEffect(() => {
      let gone = false
      if (!Loaded)
        prepare().then(
          () => gone || setReady(true),
          // Thrown while drawing, so that the boundary around it shows what happened.
          (error: unknown) => gone || setReady(() => { throw error })
        )
      return () => void (gone = true)
    }, [])
    return Loaded && <Loaded {...props} />
  }
  return { View, prepare }
}

/** Reads one after the other, whenever the computer has nothing better to do. Returns how to stop. */
export function prepareQuietly(parts: readonly { prepare: () => Promise<void> }[]): () => void {
  let request = 0
  let stopped = false
  const next = ([first, ...rest]: readonly { prepare: () => Promise<void> }[]): void => {
    if (stopped || !first) return
    request = requestIdleCallback(() => {
      // One that can't be read says so when it is opened.
      void first.prepare().catch(() => undefined).then(() => next(rest))
    })
  }
  next(parts)
  return () => {
    stopped = true
    cancelIdleCallback(request)
  }
}
