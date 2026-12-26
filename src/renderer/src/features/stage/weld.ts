import { BufferAttribute, BufferGeometry, type InterleavedBufferAttribute } from 'three'

/**
 * The same body with one point per corner and one normal for each. Millions of corners have to go
 * through this in a moment, so it uses a flat hash table instead of a `Map` with text keys.
 */
export function weld(source: BufferGeometry): BufferGeometry {
  const position = source.getAttribute('position')
  const corners = source.index?.count ?? position.count
  if (!source.boundingBox) source.computeBoundingBox()
  const box = source.boundingBox
  const span = box ? Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) : 1
  const grid = 1e5 / (span || 1)

  const size = 2 ** Math.ceil(Math.log2(position.count * 2 + 2))
  const table = new Int32Array(size).fill(-1)
  const places = new Float32Array(position.count * 3)
  const cells = new Int32Array(position.count * 3)
  const unique = new Uint32Array(position.count)
  let count = 0
  // Imported bodies are plain lists of numbers. Reading those directly takes half the time.
  const plain = position instanceof BufferAttribute && position.itemSize === 3 && !position.normalized ? position.array : null
  for (let index = 0; index < position.count; index++) {
    const x = plain?.[index * 3] ?? position.getX(index)
    const y = plain?.[index * 3 + 1] ?? position.getY(index)
    const z = plain?.[index * 3 + 2] ?? position.getZ(index)
    const a = Math.round(x * grid)
    const b = Math.round(y * grid)
    const c = Math.round(z * grid)
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (size - 1)
    let found = table[slot] ?? -1
    while (found >= 0 && (cells[found * 3] !== a || cells[found * 3 + 1] !== b || cells[found * 3 + 2] !== c)) {
      slot = (slot + 1) & (size - 1)
      found = table[slot] ?? -1
    }
    if (found < 0) {
      found = count++
      table[slot] = found
      const at = found * 3
      cells[at] = a
      cells[at + 1] = b
      cells[at + 2] = c
      places[at] = x
      places[at + 1] = y
      places[at + 2] = z
    }
    unique[index] = found
  }

  const indices = new Uint32Array(corners)
  for (let corner = 0; corner < corners; corner++) indices[corner] = unique[cornerAt(source.index, corner)] ?? 0
  const welded = new BufferGeometry()
  welded.setAttribute('position', new BufferAttribute(places.slice(0, count * 3), 3))
  welded.setIndex(new BufferAttribute(indices, 1))
  welded.computeVertexNormals()
  return welded
}

const cornerAt = (index: BufferAttribute | InterleavedBufferAttribute | null, corner: number): number =>
  index ? index.getX(corner) : corner
