import { Component, type ErrorInfo } from 'react'
import { reportFault } from '@/lib/report'
import { Button } from './Button'

/** How long the driver gets to recover before each new try, in milliseconds. */
const WAITS = [300, 1000, 3000]

const isRefusal = (error: unknown): boolean => error instanceof Error && /creating WebGL context|WebGL context could not/i.test(error.message)

interface State {
  error: unknown
  tries: number
}

/**
 * Around every 3D canvas. A graphics card can refuse a new picture for a moment, for example after
 * its driver started again. JAY then tries a few times, and the rest of the section stays usable.
 */
export class Drawing extends Component<{ children: React.ReactNode }, State> {
  override state: State = { error: null, tries: 0 }
  private timer: ReturnType<typeof setTimeout> | undefined

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error }
  }

  override componentDidCatch(error: Error, { componentStack }: ErrorInfo): void {
    if (!isRefusal(error)) return
    const wait = WAITS[this.state.tries]
    if (wait === undefined) reportFault('view', Object.assign(new Error(error.message), { name: error.name, stack: `${error.stack ?? ''}\n${componentStack ?? ''}` }))
    else this.timer = setTimeout(() => this.setState(({ tries }) => ({ error: null, tries: tries + 1 })), wait)
  }

  override componentWillUnmount(): void {
    clearTimeout(this.timer)
  }

  override render(): React.ReactNode {
    const { error, tries } = this.state
    if (error === null) return this.props.children
    // Anything else is for the boundary around the section.
    if (!isRefusal(error)) throw error
    if (tries < WAITS.length) return <p role="status" className="absolute inset-0 grid place-items-center p-10 text-center text-mute">Waiting for the graphics card…</p>
    return (
      <div role="alert" className="absolute inset-0 grid place-content-center justify-items-center gap-4 p-10 text-center">
        <p className="max-w-prose text-amber">The graphics card didn’t give JAY a 3D picture. Your work is safe. Close other apps or browser tabs with 3D or video, then try again. If that doesn’t help, restart JAY.</p>
        <Button onClick={() => this.setState({ error: null, tries: 0 })}>Try again</Button>
      </div>
    )
  }
}
