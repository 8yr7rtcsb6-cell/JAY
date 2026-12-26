import type { HistoryKind, ItemRef } from '@shared/library'
import type { CollectionName, Library } from '@shared/types'
import { flushPersist, persist } from '@/lib/persist'
import { useCad } from '@/stores/cad'
import { useChat } from '@/stores/chat'
import { useCouncil } from '@/stores/council'
import { useProjects } from '@/stores/projects'

/** Puts something from the bin back where it was. */
function bringBack(kind: CollectionName, item: Library[CollectionName][number]): void {
  const add = <Name extends CollectionName>(name: Name, list: Library[Name], put: (items: Library[Name]) => void): void => {
    const items = [item, ...list.filter(({ id }) => id !== item.id)] as Library[Name]
    put(items)
    persist(name, items)
  }
  if (kind === 'projects') add(kind, useProjects.getState().projects, (projects) => useProjects.setState({ projects }))
  if (kind === 'designs') add(kind, useCad.getState().designs, (designs) => useCad.setState({ designs }))
  if (kind === 'conversations') add(kind, useChat.getState().conversations, (conversations) => useChat.setState({ conversations }))
  if (kind === 'councils') add(kind, useCouncil.getState().councils, (councils) => useCouncil.setState({ councils }))
}

/** Each returns what went wrong, or null. */
export async function restoreFromBin(item: ItemRef): Promise<string | null> {
  await flushPersist()
  const reply = await window.jay.library.restore(item)
  if (!reply.ok) return reply.message
  bringBack(item.kind, reply.value)
  return null
}

/** Goes back to an older version. How it is now is kept as a version first. */
export async function goBackTo(kind: HistoryKind, id: string, number: number): Promise<string | null> {
  await flushPersist()
  const kept = await window.jay.library.keepVersion({ kind, id }, null)
  if (!kept.ok) return kept.message
  const reply = await window.jay.library.version(number)
  if (!reply.ok) return reply.message
  const old = { ...reply.value, updatedAt: Date.now() }
  if ('objects' in old) useProjects.getState().replace(old)
  else useCad.getState().replace(old)
  await flushPersist()
  return null
}
