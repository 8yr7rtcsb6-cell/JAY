import type { AssetFile } from '@shared/assets'

/** Small model files, written by hand so the tests know exactly what is in them. */

export const file = (path: string, content: string | Uint8Array): AssetFile => ({
  path,
  bytes: new Uint8Array(typeof content === 'string' ? new TextEncoder().encode(content) : content)
})

/** The corners of a box, two triangles for each side. */
export function boxCorners([w, h, d]: [number, number, number], [x, y, z] = [0, 0, 0]): number[][] {
  const at = (index: number): number[] => [x + (index & 1 ? w : 0), y + (index & 2 ? h : 0), z + (index & 4 ? d : 0)]
  const sides = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
  return sides.flatMap(([a = 0, b = 0, c = 0, e = 0]) => [a, b, c, a, c, e].map(at))
}

export function stl(size: [number, number, number]): Uint8Array {
  const corners = boxCorners(size)
  const view = new DataView(new ArrayBuffer(84 + (corners.length / 3) * 50))
  view.setUint32(80, corners.length / 3, true)
  corners.forEach((corner, index) =>
    corner.forEach((value, axis) =>
      view.setFloat32(84 + Math.floor(index / 3) * 50 + 12 + (index % 3) * 12 + axis * 4, value, true)
    )
  )
  return new Uint8Array(view.buffer)
}

export const ply = (size: [number, number, number], color = '255 0 0'): string => {
  const corners = boxCorners(size)
  return [
    'ply', 'format ascii 1.0', `element vertex ${corners.length}`,
    'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue',
    `element face ${corners.length / 3}`, 'property list uchar int vertex_indices', 'end_header',
    ...corners.map((corner) => `${corner.join(' ')} ${color}`),
    ...Array.from({ length: corners.length / 3 }, (_, index) => `3 ${index * 3} ${index * 3 + 1} ${index * 3 + 2}`),
    ''
  ].join('\n')
}

/** Two boxes in one file, red and see-through blue. */
export const obj = (): string => {
  const [first, second] = [boxCorners([10, 10, 10]), boxCorners([10, 20, 10], [20, 0, 0])]
  const faces = (from: number): string[] => Array.from({ length: 12 }, (_, index) => `f ${[1, 2, 3].map((corner) => from + index * 3 + corner).join(' ')}`)
  return [
    'mtllib paint.mtl', ...[...first, ...second].map((corner) => `v ${corner.join(' ')}`),
    'o Seat', 'usemtl red', ...faces(0), 'o Back', 'usemtl blue', ...faces(36), ''
  ].join('\n')
}
export const mtl = 'newmtl red\nKd 1 0 0\nNs 98\nnewmtl blue\nKd 0 0 1\nd 0.4\nPm 0.8\nPr 0.2\n'

/** One triangle. `change` edits the description before it is packed. */
export function gltf(change: (json: Record<string, unknown>) => void = () => undefined): string {
  const bytes = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Leaf', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${bytes.toString('base64')}` }]
  }
  change(json)
  return JSON.stringify(json)
}

export function glb(json: string, body = new Uint8Array(0)): Uint8Array {
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const head = Buffer.alloc(20)
  head.write('glTF')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(20 + text.length + (body.length > 0 ? 8 + body.length : 0), 8)
  head.writeUInt32LE(text.length, 12)
  head.write('JSON', 16)
  const chunk = Buffer.alloc(body.length > 0 ? 8 : 0)
  if (body.length > 0) {
    chunk.writeUInt32LE(body.length)
    chunk.writeUInt32LE(0x004e4942, 4)
  }
  return new Uint8Array(Buffer.concat([head, text, chunk, body]))
}
