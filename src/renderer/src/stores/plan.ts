import { create } from 'zustand'
import { accessFor, type Access } from '@shared/plans'

interface PlanState {
  /** Only for showing things. The main process decides for itself. */
  access: Access
  load: () => Promise<void>
}

export const usePlan = create<PlanState>()((set) => ({
  access: accessFor({ now: 0 }),
  load: async () => set({ access: await window.jay.plan.access() })
}))

/** How long a run lasts under the user's plan. The project keeps the length it was saved with. */
export const runLength = (seconds: number): number => Math.min(seconds, usePlan.getState().access.limits.simulationSeconds)
