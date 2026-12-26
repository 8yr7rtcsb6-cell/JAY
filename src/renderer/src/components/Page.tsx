interface Props {
  title: string
  description: string
  action?: React.ReactNode
  children: React.ReactNode
}

/** Frame for sections that are a scrolling page rather than the stage. */
export function Page({ title, description, action, children }: Props): React.JSX.Element {
  return (
    <section aria-label={title} className="flex h-full animate-enter flex-col">
      <header className="flex items-start justify-between gap-6 px-6 pt-5 pb-5">
        <div>
          <h2 className="font-wide text-2xl font-semibold">{title}</h2>
          <p className="mt-1 max-w-prose text-mute">{description}</p>
        </div>
        {action}
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-6 pb-8">{children}</div>
    </section>
  )
}
