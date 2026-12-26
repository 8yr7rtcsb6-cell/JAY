import type { HistoryKind } from '@shared/library'

/** A picture of the work, or an outline as long as there is none. */
export function WorkPicture({ kind, url, className = '' }: { kind: HistoryKind; url: string | null | undefined; className?: string }): React.JSX.Element {
  return (
    <span className={`grid aspect-4/3 place-items-center overflow-hidden bg-[radial-gradient(circle_at_50%_40%,var(--color-raised),var(--color-abyss)_85%)] ${className}`}>
      {url ? (
        <img src={url} alt="" draggable={false} className="size-full object-contain" />
      ) : (
        <svg viewBox="0 0 48 48" aria-hidden="true" className="w-1/4 fill-none stroke-mute/50 stroke-1.5">
          {kind === 'projects' ? <path d="M24 6l16 9v18l-16 9-16-9V15zM8 15l16 9 16-9M24 24v18" /> : <path d="M8 8h32v32H8zM24 18a6 6 0 1 0 0 12 6 6 0 0 0 0-12M8 14h32M14 8v32" />}
        </svg>
      )}
    </span>
  )
}
