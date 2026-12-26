import type { Box3, BufferGeometry, Matrix4, MeshStandardMaterial } from 'three'

export interface ModelMesh {
  name: string
  /** In the file's own units, with its middle at the origin. */
  geometry: BufferGeometry
  material: MeshStandardMaterial
}

/** A place in the model's hierarchy: a body, or a group of other parts. */
export interface ModelPart {
  name: string
  /** Position in `parts`. A parent always comes before what it holds. */
  parent: number | null
  matrix: Matrix4
  /** Position in `meshes`, or null for a group. */
  mesh: number | null
}

export interface Model {
  meshes: ModelMesh[]
  parts: ModelPart[]
  box: Box3
  triangles: number
  textures: number
  warnings: string[]
}

/** Its message is shown to the user. */
export class ModelError extends Error {}
