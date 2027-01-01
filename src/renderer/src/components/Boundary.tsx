import { Component, type ErrorInfo } from 'react'
import { reportFault } from '@/lib/report'
import { Button } from './Button'

interface Props {
  children: React.ReactNode
}

interface State {
  broken: boolean
  /** In the program's own words, so that a picture of the window is enough to find the cause. */
  reason: string
}

/** When one part of the window breaks, the rest goes on, and ULTRON hears about it. React only offers this as a class. */
export class Boundary extends Component<Props, State> {
  override state: State = { broken: false, reason: '' }

  static getDerivedStateFromError(error: unknown): State {
    return { broken: true, reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) }
  }

  override componentDidCatch(error: Error, { componentStack }: ErrorInfo): void {
    const stack = `${error.stack ?? ''}\n${componentStack ?? ''}`
    reportFault('view', Object.assign(new Error(error.message), { name: error.name, stack }))
  }

  override render(): React.ReactNode {
    if (!this.state.broken) return this.props.children
    return (
      <div role="alert" className="grid h-full place-content-center gap-4 p-8 text-center">
        <p className="max-w-prose">This part of JAY stopped working. Your saved work is safe, and everything else goes on.</p>
        {this.state.reason && <p className="max-w-prose text-sm wrap-anywhere text-mute select-text">What went wrong: {this.state.reason}</p>}
        <Button className="mx-auto" onClick={() => this.setState({ broken: false, reason: '' })}>Open it again</Button>
      </div>
    )
  }
}
