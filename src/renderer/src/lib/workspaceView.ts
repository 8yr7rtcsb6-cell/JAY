import { Vector3 } from 'three'
import type { SceneObject, Vec3 } from '@shared/scene'
import { MOST_VIEWED, type WorkspaceObject, type WorkspaceView } from '@shared/workspace'
import { boxOf } from '@/features/stage/bounds'
import { useProjects } from '@/stores/projects'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { mayBeBuilding } from './buildRequest'

/** Whether people see the workspace they talk about, and may change it. */
export function isWorkspaceOpen(): boolean {
  const { section } = useUi.getState()
  return section === 'dashboard' || section === 'studio' || section === 'physics'
}

const round = (value: number): number => Math.round(value * 10) / 10

/** The scene as a model gets to know it, with the real ids kept here. The selection goes first. */
export function describe(objects: SceneObject[], selectedIds: string[]): { view: WorkspaceView; refs: Map<string, string> } {
  const chosen = new Set(selectedIds)
  const listed = objects.toSorted((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id))).slice(0, MOST_VIEWED)
  const refOf = new Map(listed.map(({ id }, index) => [id, `o${index + 1}`]))
  const seen = listed.map((object): WorkspaceObject => {
    const box = boxOf(objects, [object.id])
    const empty = box.isEmpty()
    const middle = empty ? new Vector3(...object.position) : box.getCenter(new Vector3())
    const inside = object.parentId ? refOf.get(object.parentId) : undefined
    return {
      ref: refOf.get(object.id) ?? '',
      name: object.name.slice(0, 60),
      kind: object.kind === 'mesh' ? 'imported model' : object.kind,
      size: empty ? null : (box.getSize(new Vector3()).toArray().map(round) as Vec3),
      x: round(middle.x),
      z: round(middle.z),
      bottom: round(empty ? middle.y : box.min.y),
      ...(object.kind === 'group' ? {} : { color: object.color }),
      ...(inside ? { inside } : {}),
      ...(chosen.has(object.id) ? { selected: true as const } : {})
    }
  })
  return {
    view: { objects: seen, more: objects.length - listed.length },
    refs: new Map([...refOf].map(([id, ref]) => [ref, id]))
  }
}

/** What a request for the workspace was about, so its commands can't end up in another project. */
export interface BuildContext {
  view: WorkspaceView
  refs: ReadonlyMap<string, string>
  projectId: string
}

/** Describes the scene when a message may be an instruction for it. Null for everything else. */
export function contextFor(text: string, sure: boolean): BuildContext | null {
  const { objects, selectedIds } = useStudio.getState()
  if (!sure) {
    const { section } = useUi.getState()
    if (!isWorkspaceOpen() || !mayBeBuilding(text, objects, section === 'studio')) return null
  }
  const { view, refs } = describe(objects, selectedIds)
  return { view: sure ? { ...view, sure } : view, refs, projectId: useProjects.getState().currentId }
}
