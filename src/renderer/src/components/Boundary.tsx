import { Component, type ErrorInfo } from 'react'
import { reportFault } from '@/lib/report'
import { Button } from './Button'

interface Props {
  children: React.ReactNode
}

/** When one part of the window breaks, the rest goes on, and ULTRON hears about it. React only offers this as a class. */
export class Boundary extends Component<Props, { broken: boolean }> {
  override state = { broken: false }

  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true }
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
        <Button className="mx-auto" onClick={() => this.setState({ broken: false })}>Open it again</Button>
      </div>
    )
  }
}
