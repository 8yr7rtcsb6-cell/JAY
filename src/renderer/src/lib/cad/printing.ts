import type { CadBody, CadPart } from '@shared/cad'

/** Files for 3D printing, in millimetres with Z up. */

/** Binary STL with every body in it. It knows neither parts nor colours. */
export function stlOfBodies(bodies: Pick<CadBody, 'points' | 'corners'>[]): Uint8Array<ArrayBuffer> {
  const count = bodies.reduce((sum, { corners }) => sum + corners.length / 3, 0)
  const view = new DataView(new ArrayBuffer(84 + count * 50))
  view.setUint32(80, count, true)
  let at = 84
  for (const { points, corners } of bodies) {
    for (let i = 0; i < corners.length; i += 3) {
      const place = (corner: number, axis: number): number => points[(corners[i + corner] ?? 0) * 3 + axis] ?? 0
      const [a, b] = [1, 2].map((corner) => [0, 1, 2].map((axis) => place(corner, axis) - place(0, axis)))
      const [ax = 0, ay = 0, az = 0] = a ?? []
      const [bx = 0, by = 0, bz = 0] = b ?? []
      const normal = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
      const far = Math.hypot(...normal) || 1
      normal.forEach((value, axis) => view.setFloat32(at + axis * 4, value / far, true))
      for (let corner = 0; corner < 3; corner++) {
        for (let axis = 0; axis < 3; axis++) view.setFloat32(at + 12 + corner * 12 + axis * 4, place(corner, axis), true)
      }
      at += 50
    }
  }
  return new Uint8Array(view.buffer)
}

const escape = (text: string): string =>
  text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

/** One object per part, with its name and colour. */
export async function threeMfOf(name: string, parts: Pick<CadPart, 'id' | 'name' | 'color'>[], bodies: Pick<CadBody, 'id' | 'points' | 'corners'>[]): Promise<Uint8Array<ArrayBuffer>> {
  const known = bodies.map((body) => ({ body, part: parts.find(({ id }) => id === body.id) }))
  const colours = known.map(({ part }) => `<base name="${escape(part?.name ?? 'Part')}" displaycolor="${part?.color ?? '#808080'}"/>`).join('')
  const objects = known.map(({ body: { points, corners }, part }, index) => {
    // Faces have their own corners here, but in the file neighbours have to share them, or the body counts as open.
    const numbers = new Map<string, number>()
    const places: string[] = []
    const shared = Array.from({ length: points.length / 3 }, (_, i) => {
      const [x, y, z] = [0, 1, 2].map((axis) => String(Math.round((points[i * 3 + axis] ?? 0) * 1e5) / 1e5))
      const key = `${x} ${y} ${z}`
      const before = numbers.get(key)
      if (before !== undefined) return before
      numbers.set(key, places.length)
      return places.push(`<vertex x="${x}" y="${y}" z="${z}"/>`) - 1
    })
    const triangles: string[] = []
    for (let i = 0; i < corners.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => shared[corners[i + corner] ?? 0])
      if (a !== b && b !== c && a !== c) triangles.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`)
    }
    return `<object id="${index + 2}" type="model" name="${escape(part?.name ?? 'Part')}" pid="1" pindex="${index}"><mesh><vertices>${places.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`
  })
  const items = known.map((_, index) => `<item objectid="${index + 2}"/>`).join('')
  const head = '<?xml version="1.0" encoding="UTF-8"?>\n'
  return zipOf({
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    '3D/3dmodel.model': `${head}<model unit="millimeter" xml:lang="en" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${escape(name)}</metadata><metadata name="Application">JAY</metadata><resources><basematerials id="1">${colours}</basematerials>${objects.join('')}</resources><build>${items}</build></model>`
  })
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value
})
function checksum(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) value = (TABLE[(value ^ byte) & 255] ?? 0) ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

/** A ZIP archive, packed by the browser itself. */
async function zipOf(files: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  const pieces: Uint8Array<ArrayBuffer>[] = []
  const index: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  const record = (signature: number, fields: [size: 2 | 4, value: number][], name = new Uint8Array()): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(4 + fields.reduce((sum, [size]) => sum + size, 0) + name.length)
    const view = new DataView(bytes.buffer)
    view.setUint32(0, signature, true)
    let place = 4
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(place, value, true)
      else view.setUint32(place, value, true)
      place += size
    }
    bytes.set(name, place)
    return bytes
  }
  for (const [name, text] of Object.entries(files)) {
    const label = new TextEncoder().encode(name)
    const plain = new TextEncoder().encode(text)
    const packed = new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    // Version, flags, method (deflate), time, date (1 January 1980), checksum and sizes.
    const facts: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, 8], [2, 0], [2, 33], [4, checksum(plain)], [4, packed.length], [4, plain.length], [2, label.length], [2, 0]]
    index.push(record(0x02014b50, [[2, 20], ...facts, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]], label))
    const start = record(0x04034b50, facts, label)
    pieces.push(start, packed)
    at += start.length + packed.length
  }
  const size = index.reduce((sum, { length }) => sum + length, 0)
  pieces.push(...index, record(0x06054b50, [[2, 0], [2, 0], [2, index.length], [2, index.length], [4, size], [4, at], [2, 0]]))
  return new Uint8Array(await new Blob(pieces).arrayBuffer())
}
