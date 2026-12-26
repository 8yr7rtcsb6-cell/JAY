import { ConfirmButton } from '@/components/Button'
import { formatWhen } from '@/lib/time'
import { useCouncil } from '@/stores/council'

export function PastCouncils(): React.JSX.Element | null {
  const councils = useCouncil((state) => state.councils)
  const { open, remove } = useCouncil.getState()
  if (councils.length === 0) return null
  return (
    <section aria-label="Earlier councils" className="mt-10">
      <h3 className="mb-3 font-wide text-lg font-semibold">Earlier</h3>
      <ul className="divide-y divide-line border-y border-line">
        {councils.map(({ id, question, createdAt }) => (
          <li key={id} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => open(id)}
              className="flex min-w-0 flex-1 items-baseline gap-4 py-2.5 text-left transition-colors hover:text-cyan"
            >
              <span className="min-w-0 flex-1 truncate">{question}</span>
              <span className="shrink-0 text-sm text-mute">{formatWhen(createdAt)}</span>
            </button>
            <ConfirmButton label="Delete" target={question} onConfirm={() => remove(id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
