import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import type { CadBody, CadPart } from '@shared/cad'

/** Smooth across a round face and sharp between faces, because faces don't share points. */
export function geometryOfBody({ points, normals, corners }: Pick<CadBody, 'points' | 'normals' | 'corners'>): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(points, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setIndex(new BufferAttribute(corners, 1))
  return geometry
}

/** The triangles of one face. */
export function faceGeometry({ points, corners, faces }: CadBody, index: number): BufferGeometry {
  const start = faces.slice(0, index).reduce((sum, face) => sum + face.corners, 0)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(points, 3))
  geometry.setIndex(new BufferAttribute(corners.slice(start, start + (faces[index]?.corners ?? 0)), 1))
  return geometry
}

/** The points along one edge. */
export function edgePoints({ lines, edges }: CadBody, index: number): Float32Array {
  const start = edges.slice(0, index).reduce((sum, edge) => sum + edge.points, 0) * 3
  return lines.slice(start, start + (edges[index]?.points ?? 0) * 3)
}

/** A model for the workspace: one body per part, in metres with Y up, as glTF wants it. */
export async function glbOf(parts: CadPart[], bodies: CadBody[]): Promise<Uint8Array<ArrayBuffer>> {
  const group = new Group()
  // Put into the bodies themselves, so a part arrives in the workspace unturned and at scale 1.
  const toMetres = new Matrix4().makeRotationX(-Math.PI / 2).scale(new Vector3(0.001, 0.001, 0.001))
  for (const body of bodies) {
    const part = parts.find(({ id }) => id === body.id)
    const mesh = new Mesh(
      geometryOfBody({ corners: body.corners, points: body.points.slice(), normals: body.normals.slice() }).applyMatrix4(toMetres),
      new MeshStandardMaterial({ color: part?.color ?? '#ffffff', roughness: 0.45, metalness: 0.1 })
    )
    mesh.name = part?.name ?? 'Part'
    group.add(mesh)
  }
  const data = await new GLTFExporter().parseAsync(group, { binary: true })
  return new Uint8Array(data as ArrayBuffer)
}
