import type { DatabaseSync } from 'node:sqlite'
import type { ItemRef, SearchHit } from '@shared/library'
import type { CollectionName } from '@shared/types'

const words = (text: string): string[] => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** Quoted, so nothing the user types is read as a search command. */
const quoted = (word: string): string => `"${word}"*`

interface Row {
  kind: CollectionName
  id: string
  title: string
  at: number
  text: string
}
/**
 * The index holds everything in readable words, so it is only ever in memory. It is filled each time
 * the library opens.
 */
export const INDEX = "ATTACH DATABASE ':memory:' AS live; CREATE VIRTUAL TABLE live.search USING fts5 (title, body, tokenize = 'unicode61 remove_diacritics 2');"

const FROM = 'FROM search JOIN items ON items.n = search.rowid WHERE search MATCH ? AND items.deleted IS NULL'

/** Finds everything that has all the words. The last one may be unfinished. */
export function searchLibrary(db: DatabaseSync, query: string, limit = 60): SearchHit[] {
  const wanted = words(query).slice(0, 12)
  if (wanted.length === 0) return []
  const rows = db
    .prepare(`SELECT items.kind, items.id, search.title, items.at, snippet(search, 1, '', '', '…', 24) AS text ${FROM} ORDER BY bm25(search, 4, 1) LIMIT ?`)
    .all(wanted.map(quoted).join(' '), limit) as unknown as Row[]
  return rows.map((row) => ({ ...row, text: row.text.replace(/\s+/g, ' ').trim() }))
}

const COMMON = new Set(
  `about above after again against all also and any are aren because been before being below between both but can cannot could did does doing don down during each few for from further get give good had has have having hello her here hers him his how its itself just know let like list make many may maybe more most much must need new not now off once one only other our out over own please said same say see she should show some such tell than thank thanks that the their them then there these they thing things think this those through time too two under until use used using very want was way well were what when where which while who whom why will with work would write yes yet you your yours jay
  aber alle als auch auf aus bei bin bis das dass dein dem den der des die dies doch ein eine einem einen einer eines für hat hier ich ihr ist kann kein mein mit nach nicht noch nur oder sein sich sie sind über und uns von war was wie wir wird zum zur`.split(/\s+/)
)
/** "What did we decide last time?" asks for the past, so one shared word is enough. */
const PAST = /\b(?:last time|earlier|before|previous(?:ly)?|yesterday|last (?:week|month)|remember|we (?:talked|discussed|decided|said|did)|did (?:we|i))\b/i

export const significant = (text: string): string[] => [...new Set(words(text))].filter((word) => word.length > 2 && !COMMON.has(word)).slice(0, 10)

/** Earlier things that share enough words with a question to be of use. */
export function relatedTo(db: DatabaseSync, question: string, kinds: CollectionName[], without: ItemRef[], limit: number): SearchHit[] {
  const terms = significant(question)
  if (terms.length === 0) return []
  const shared = new Map<number, number>()
  for (const term of terms) {
    for (const row of db.prepare('SELECT rowid AS n FROM search WHERE search MATCH ?').all(quoted(term))) {
      shared.set(Number(row['n']), (shared.get(Number(row['n'])) ?? 0) + 1)
    }
  }
  const enough = PAST.test(question) ? 1 : 2
  const rows = db
    .prepare(`SELECT search.rowid AS n, items.kind, items.id, search.title, items.at, snippet(search, 1, '', '', '…', 48) AS text ${FROM} ORDER BY bm25(search, 4, 1) LIMIT 40`)
    .all(terms.map(quoted).join(' OR ')) as unknown as (Row & { n: number })[]
  return rows
    .filter(({ n, kind, id }) => (shared.get(n) ?? 0) >= enough && kinds.includes(kind) && !without.some((ref) => ref.kind === kind && ref.id === id))
    .toSorted((a, b) => (shared.get(b.n) ?? 0) - (shared.get(a.n) ?? 0))
    .slice(0, limit)
    .map(({ kind, id, title, at, text }) => ({ kind, id, title, at, text: text.replace(/\s+/g, ' ').trim() }))
}
