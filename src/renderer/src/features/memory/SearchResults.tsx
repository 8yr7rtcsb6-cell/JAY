import { useEffect, useState } from 'react'
import { KIND_NAMES, type SearchHit } from '@shared/library'
import { openItem } from '@/lib/openItem'
import { flushPersist } from '@/lib/persist'
import { formatWhen } from '@/lib/time'

const DELAY_MS = 150
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Finds words in everything JAY has stored. */
export function SearchResults({ query }: { query: string }): React.JSX.Element | null {
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      flushPersist()
        .then(() => window.jay.library.search(query))
        .then(
          (found) => current && setHits(found),
          (error: unknown) => console.error('The search failed', error)
        )
    }, DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query])
  if (!hits) return null
  if (hits.length === 0) return <p className="py-8 text-center text-mute">Nothing has all of these words.</p>
  return (
    <ul aria-label="Results" className="divide-y divide-line border-y border-line">
      {hits.map((hit) => (
        <li key={`${hit.kind} ${hit.id}`}>
          <button type="button" onClick={() => openItem(hit)} className="group w-full py-3 text-left">
            <span className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate font-medium transition-colors group-hover:text-cyan">{hit.title}</span>
              <span className="shrink-0 text-sm text-mute">
                {capital(KIND_NAMES[hit.kind].one)}, {formatWhen(hit.at)}
              </span>
            </span>
            {hit.text && <span className="mt-0.5 line-clamp-2 block text-sm text-mute">{hit.text}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}
