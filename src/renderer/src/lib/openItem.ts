import type { ItemRef } from '@shared/library'
import { useCad } from '@/stores/cad'
import { useChat } from '@/stores/chat'
import { useCouncil } from '@/stores/council'
import { useProjects } from '@/stores/projects'
import { useUi } from '@/stores/ui'

/** Goes to where something lives. */
export function openItem({ kind, id }: ItemRef): void {
  const { go } = useUi.getState()
  switch (kind) {
    case 'conversations':
      return useChat.getState().open(id)
    case 'memories':
      return go('memory')
    case 'councils':
      useCouncil.getState().open(id)
      return go('council')
    case 'projects':
      if (useProjects.getState().currentId !== id) useProjects.getState().open(id)
      return go('studio')
    case 'designs':
      if (useCad.getState().currentId !== id) useCad.getState().open(id)
      return go('cad')
  }
}
