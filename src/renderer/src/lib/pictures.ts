import { Box3, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three'
import type { CadDesign } from '@shared/cad'
import type { Project } from '@shared/scene'
import { sceneFrom } from '@/features/forge/export'
import { isSolid } from '@/features/stage/objects'
import { geometryOfBody } from '@/lib/cad/shape'
import { drawPicture } from '@/lib/models/preview'
import { useAssets } from '@/stores/assets'
import { currentOf, useCad } from '@/stores/cad'
import { useFiling } from '@/stores/filing'
import { useProjects } from '@/stores/projects'

/** Long enough that a picture never gets in the way of an edit. */
const QUIET_MS = 4000
const SIZE = { width: 320, height: 240 }

const isOld = ({ id, updatedAt }: { id: string; updatedAt: number }): boolean => (useFiling.getState().pictures[id]?.at ?? -1) < updatedAt

async function pictureOf(node: Object3D): Promise<Uint8Array<ArrayBuffer> | null> {
  const box = new Box3().setFromObject(node)
  return box.isEmpty() ? null : drawPicture(node, box, SIZE, 'image/webp')
}

async function pictureProject(project: Project): Promise<void> {
  if (!project.objects.some(({ kind }) => isSolid(kind))) return
  // A model that is gone just isn't in the picture.
  for (const { source } of project.objects) if (source) await useAssets.getState().ensure(source.asset)
  const picture = await pictureOf(sceneFrom(project.objects))
  if (picture) useFiling.getState().setPicture({ kind: 'projects', id: project.id }, picture, project.updatedAt)
}

/** Only for the open design, because JAY has built it already. */
async function pictureDesign(design: CadDesign): Promise<void> {
  const { bodies, building, problem, mode, pickingFor } = useCad.getState()
  if (building || problem || bodies.length === 0 || mode !== 'model' || pickingFor) return
  const group = new Group()
  for (const body of bodies) {
    const color = design.parts.find(({ id }) => id === body.id)?.color ?? '#ffffff'
    group.add(new Mesh(geometryOfBody({ corners: body.corners, points: body.points.slice(), normals: body.normals.slice() }), new MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1 })))
  }
  // CAD counts upwards along Z.
  group.rotation.x = -Math.PI / 2
  const picture = await pictureOf(new Group().add(group))
  if (picture) useFiling.getState().setPicture({ kind: 'designs', id: design.id }, picture, design.updatedAt)
}

let busy = false
/** Draws what has no picture yet or an old one, one after the other. */
export async function refreshPictures(): Promise<void> {
  if (busy) return
  busy = true
  try {
    for (const project of useProjects.getState().projects.filter(isOld)) await pictureProject(project)
    const design = currentOf(useCad.getState())
    if (design && isOld(design)) await pictureDesign(design)
  } catch (error) {
    console.error('A picture could not be drawn', error)
  } finally {
    busy = false
  }
}

/** Keeps the pictures up to date, a little after the last change. */
export function watchPictures(): () => void {
  let timer = 0
  const later = (): void => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void refreshPictures(), QUIET_MS)
  }
  const off = [
    useProjects.subscribe((now, before) => now.projects !== before.projects && later()),
    useCad.subscribe((now, before) => now.bodies !== before.bodies && later())
  ]
  return () => {
    clearTimeout(timer)
    off.forEach((stop) => stop())
  }
}
