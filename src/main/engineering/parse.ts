import { CAD_LIMITS, parseCut, parseDesign, parseShifts, parseTargets, type CadDesign, type Cut, type Shifts, type Target } from '@shared/cad'
import { MOST_MESHES, parseMeshStep, TOOLS, type MeshStep, type ToolId } from '@shared/engineering'
import { Refusal } from '@shared/fields'
import { isRecord } from '../services/guards'

const MOST_MESH_BYTES = 200 * 1024 * 1024

const open = (value: unknown): Record<string, unknown> => {
  if (!isRecord(value)) throw new Refusal('Invalid request')
  return value
}
const cutOf = (value: unknown): Cut | null => (value === null || value === undefined ? null : parseCut(value))

export function parseTool(value: unknown): ToolId {
  const tool = TOOLS.find((entry) => entry === value)
  if (!tool) throw new Refusal('Unknown program')
  return tool
}

export function parseBuild(value: unknown): { design: CadDesign; cut: Cut | null } {
  const { design, cut } = open(value)
  return { design: parseDesign(design), cut: cutOf(cut) }
}

export function parseMeasure(value: unknown): { design: CadDesign; cut: Cut | null; targets: [Target, Target] } {
  const { design, cut, targets } = open(value)
  return { design: parseDesign(design), cut: cutOf(cut), targets: parseTargets(targets) }
}

export function parseDraw(value: unknown): { design: CadDesign; cut: Cut | null; shifts: Shifts } {
  const { design, cut, shifts } = open(value)
  return { design: parseDesign(design), cut: cutOf(cut), shifts: parseShifts(shifts ?? {}) }
}

export function parseStepBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Refusal('Invalid file')
  if (value.length > CAD_LIMITS.step) throw new Refusal(`STEP files can be up to ${CAD_LIMITS.step / 1024 / 1024} MB.`)
  return value
}

/** Binary STL whose length fits the number of triangles it names. */
export function parseMeshRequest(value: unknown): { step: MeshStep; meshes: Uint8Array[] } {
  const { step, meshes } = open(value)
  if (!Array.isArray(meshes) || meshes.length === 0 || meshes.length > MOST_MESHES) {
    throw new Refusal(`Select 1 to ${MOST_MESHES} models.`)
  }
  let total = 0
  const checked = meshes.map((mesh: unknown): Uint8Array => {
    if (!(mesh instanceof Uint8Array) || mesh.length < 84) throw new Refusal('Invalid model')
    const view = new DataView(mesh.buffer, mesh.byteOffset, mesh.byteLength)
    if (view.getUint32(80, true) * 50 + 84 !== mesh.length || mesh.length === 84) throw new Refusal('Invalid model')
    total += mesh.length
    return mesh
  })
  if (total > MOST_MESH_BYTES) throw new Refusal('These models have too much detail for one step. Simplify them first.')
  return { step: parseMeshStep(step), meshes: checked }
}
