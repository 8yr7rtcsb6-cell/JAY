import { AXES } from './cad'
import { isRecord, number, oneOf, readShape, Refusal, shape, whole, type ReadShape } from './fields'

/** Programs the user can add. JAY works without them. */
export const TOOLS = ['freecad', 'blender', 'orcaslicer'] as const
export type ToolId = (typeof TOOLS)[number]
/** These run JAY’s own worker scripts. OrcaSlicer is a command line program. */
export type WorkerId = Exclude<ToolId, 'orcaslicer'>

export const TOOL_INFO: Record<ToolId, { name: string; site: string; use: string }> = {
  freecad: { name: 'FreeCAD', site: 'https://www.freecad.org/downloads.php', use: 'Exact CAD designs and STEP files' },
  blender: { name: 'Blender', site: 'https://www.blender.org/download/', use: 'Editing mesh models' },
  orcaslicer: { name: 'OrcaSlicer', site: 'https://github.com/OrcaSlicer/OrcaSlicer/releases', use: 'Files for 3D printers' }
}

export interface ToolStatus {
  id: ToolId
  /** `broken` means it is there, but a test job didn't work. */
  state: 'ready' | 'missing' | 'broken'
  version: string
  /** Where it is. Empty when there is none. */
  path: string
  /** The user picked it, instead of JAY finding it. */
  chosen: boolean
}

/** An answer from a worker. `part` and `step` say which feature couldn't be done. */
export type WorkReply<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; cancelled?: true; part?: string; step?: number }

const length = number(0.01, 2000)
/** What Blender may do to a mesh. */
const MESH_STEPS = {
  /** The first model stays, the others are joined to it, cut from it, or only the overlap is kept. */
  boolean: shape({ mode: oneOf(['join', 'cut', 'overlap']) }, {}),
  round: shape({ width: length, segments: whole(1, 12), angle: number(1, 180) }, {}),
  slice: shape({ axis: oneOf(AXES), at: number(-10_000, 10_000), keep: oneOf(['below', 'above']) }, {}),
  hollow: shape({ thickness: length }, {}),
  simplify: shape({ ratio: number(0.01, 1) }, {}),
  smooth: shape({ levels: whole(1, 3) }, {}),
  repair: shape({}, {})
}
export type MeshStepName = keyof typeof MESH_STEPS
export type MeshStep = { [K in MeshStepName]: { do: K } & ReadShape<(typeof MESH_STEPS)[K]> }[MeshStepName]
export const MOST_MESHES = 20

export function parseMeshStep(value: unknown): MeshStep {
  if (!isRecord(value)) throw new Refusal('A step has to be an object')
  const { do: verb, ...rest } = value
  const known = Object.keys(MESH_STEPS).find((entry): entry is MeshStepName => entry === verb)
  if (!known) throw new Refusal(`"do" has to be one of ${Object.keys(MESH_STEPS).join(', ')}`)
  return { do: known, ...readShape(MESH_STEPS[known], rest) } as MeshStep
}

export interface MeshFacts {
  triangles: number
  /** Cubic millimetres. Only means something for a closed mesh. */
  volume: number
  area: number
  /** Edges without exactly two faces. None means the mesh is closed. */
  openEdges: number
}

export interface MeshResult {
  /** Binary STL, in the same place as the models that went in. */
  stl: Uint8Array<ArrayBuffer>
  before: MeshFacts[]
  after: MeshFacts
}
