import type { HistoryKind } from '@shared/library'
import type { CadDesign } from '@shared/cad'
import type { Project } from '@shared/scene'

/** A 3D scene or a CAD design, as the Projects page shows it. */
export interface Work {
  kind: HistoryKind
  id: string
  name: string
  updatedAt: number
  count: number
}

export const KIND_LABEL: Record<HistoryKind, string> = { projects: '3D scene', designs: 'CAD design' }
export const countLabel = (kind: HistoryKind, count: number): string => {
  const word = kind === 'projects' ? 'object' : 'part'
  return `${count} ${count === 1 ? word : `${word}s`}`
}
export const worksFrom = (projects: Project[], designs: CadDesign[]): Work[] => [
  ...projects.map(({ id, name, updatedAt, objects }): Work => ({ kind: 'projects', id, name, updatedAt, count: objects.length })),
  ...designs.map(({ id, name, updatedAt, parts }): Work => ({ kind: 'designs', id, name, updatedAt, count: parts.length }))
]
