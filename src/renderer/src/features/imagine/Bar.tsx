/** How far something is, from 0 to 1. */
export function Bar({ label, done }: { label: string; done: number }): React.JSX.Element {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(done * 100)} className="h-1 overflow-hidden rounded-full bg-raised">
      <div className="h-full origin-left bg-cyan transition-transform duration-300" style={{ transform: `scaleX(${done})` }} />
    </div>
  )
}
