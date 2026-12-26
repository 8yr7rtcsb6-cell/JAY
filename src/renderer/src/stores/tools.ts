import { create } from 'zustand'
import type { ToolId, ToolStatus } from '@shared/engineering'

interface ToolsState {
  /** Null until something needs to know. Looking for the programs starts them once. */
  tools: ToolStatus[] | null
  looking: boolean
  look: (fresh?: boolean) => Promise<void>
  choose: (tool: ToolId) => Promise<void>
  forget: (tool: ToolId) => Promise<void>
}

export const useTools = create<ToolsState>()((set, get) => {
  const ask = async (question: Promise<ToolStatus[]>): Promise<void> => {
    set({ looking: true })
    try {
      set({ tools: await question })
    } finally {
      set({ looking: false })
    }
  }
  return {
    tools: null,
    looking: false,
    look: async (fresh = false) => {
      if (get().looking || (get().tools && !fresh)) return
      await ask(window.jay.tools.status(fresh))
    },
    choose: (tool) => ask(window.jay.tools.choose(tool)),
    forget: (tool) => ask(window.jay.tools.forget(tool))
  }
})

export const toolOf = (tools: ToolStatus[] | null, id: ToolId): ToolStatus | undefined => tools?.find((tool) => tool.id === id)
