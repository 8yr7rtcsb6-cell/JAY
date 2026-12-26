import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { referencesOf, textureName, tidyPath, type AssetFile, type AssetFormat } from '@shared/assets'
import { checkAsset } from '../src/main/assets/check'
import { parseAssetChange, parseAssetId, parseAssetUpload } from '../src/main/assets/parse'
import { createAssetStore } from '../src/main/assets/store'
import { file, glb, gltf, mtl, obj, ply, stl } from './models'
import { testSafe } from './safe'

const check = (format: AssetFormat, content: string | Uint8Array, ...more: AssetFile[]): string[] =>
  checkAsset(format, [file(`model.${format}`, content), ...more])
type Json = Record<string, unknown>
const first = (json: Json, list: string): Json => (json[list] as Json[])[0] as Json

describe('checking a model', () => {
  it('accepts every format', () => {
    expect(check('stl', stl([1, 2, 3]))).toEqual([])
    expect(check('stl', 'solid a\nfacet normal 0 0 1\nouter loop\nendloop\nendfacet\nendsolid a')).toEqual([])
    expect(check('ply', ply([1, 2, 3]))).toEqual([])
    expect(check('obj', obj(), file('paint.mtl', mtl))).toEqual([])
    expect(check('gltf', gltf())).toEqual([])
    expect(check('glb', glb(gltf()))).toEqual([])
  })

  it('refuses files that are cut off, empty or something else', () => {
    expect(() => check('stl', stl([1, 2, 3]).slice(0, 200))).toThrow('incomplete')
    expect(() => check('stl', 'solid a\nfacet normal 0 0 1\nendfacet\n')).toThrow('incomplete')
    expect(() => check('stl', 'hello')).toThrow('isn’t an STL')
    expect(() => check('ply', 'hello')).toThrow('isn’t a PLY')
    expect(() => check('ply', ply([1, 1, 1]).slice(0, 260))).toThrow('incomplete')
    expect(() => check('ply', ply([1, 1, 1]).replace(/element face \d+/, 'element face 0'))).toThrow('cloud of points')
    expect(() => check('obj', 'v 0 0 0\n')).toThrow('no surfaces')
    expect(() => check('glb', new Uint8Array(40))).toThrow('isn’t a GLB')
    expect(() => check('glb', glb(gltf()).slice(0, 100))).toThrow('incomplete')
    expect(() => check('gltf', '{')).toThrow('incomplete')
  })

  it('refuses counts that would fill the memory', () => {
    const huge = new Uint8Array(84)
    new DataView(huge.buffer).setUint32(80, 0xffffffff, true)
    expect(() => check('stl', huge)).toThrow('incomplete')
    expect(() => check('ply', ply([1, 1, 1]).replace(/element vertex \d+/, 'element vertex 999999999'))).toThrow('more than 2 million')
    expect(() => check('gltf', gltf((json) => { const a = first(json, 'accessors'); a['count'] = 1e9; delete a['bufferView'] }))).toThrow('more than 2 million')
  })

  it('refuses glTF that points outside of its data or into itself', () => {
    expect(() => check('gltf', gltf((json) => { first(json, 'accessors')['count'] = 4 }))).toThrow('incomplete')
    expect(() => check('gltf', gltf((json) => { first(json, 'bufferViews')['byteOffset'] = -8 }))).toThrow('incomplete')
    expect(() => check('gltf', gltf((json) => { first(json, 'nodes')['children'] = [0] }))).toThrow('tangled')
  })

  it('says what is missing or can’t be read', () => {
    expect(() => check('gltf', gltf((json) => { first(json, 'buffers')['uri'] = 'leaf.bin' }))).toThrow('leaf.bin is missing')
    expect(() => check('gltf', gltf((json) => { json['extensionsRequired'] = ['KHR_draco_mesh_compression'] }))).toThrow('Draco')
    expect(check('obj', obj())).toEqual([expect.stringContaining('paint.mtl')])
    expect(check('gltf', gltf((json) => { json['images'] = [{ uri: 'bark.png' }] }))).toEqual([expect.stringContaining('bark.png')])
    expect(check('gltf', gltf((json) => { json['images'] = [{ uri: 'https://example.com/a.png' }] })).join()).toContain('never downloads')
  })

  it('refuses pictures that aren’t, or are far too large', () => {
    const png = Buffer.alloc(33)
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png)
    png.writeUInt32BE(60000, 16)
    png.writeUInt32BE(60000, 20)
    const model = gltf((json) => { json['images'] = [{ uri: 'bark.png' }] })
    expect(() => check('gltf', model, file('bark.png', png))).toThrow('pixels')
    expect(() => check('gltf', model, file('bark.png', 'not a picture'))).toThrow()
  })
})

describe('references', () => {
  it('can’t leave the folder of the asset', () => {
    expect(tidyPath('../../etc/passwd')).toBe('etc/passwd')
    expect(tidyPath('C:\\art\\my%20wood.png')).toBe('art/my wood.png')
    expect(tidyPath('100%.png')).toBe('100%.png')
  })

  it('finds buffers, textures and material files', () => {
    expect(referencesOf('a.gltf', gltf((json) => { json['images'] = [{ uri: 'a.png' }, { uri: 'data:image/png,' }] }))).toEqual(['a.png'])
    expect(referencesOf('a.obj', 'mtllib my paint.mtl\r\nv 0 0 0')).toEqual(['my paint.mtl'])
    expect(referencesOf('a.mtl', 'map_Kd -s 1 1 1 dark wood.png\nmap_Bump -bm 0.5 bump.jpg')).toEqual(['dark wood.png', 'bump.jpg'])
    expect(textureName('-o 0.5 0.5 a.png')).toBe('a.png')
  })
})

describe('what the window may ask for', () => {
  const id = '3f0e1c52-6d1b-4a57-9a55-2f4f3f0a8d11'
  it('refuses paths and ids that point elsewhere', () => {
    expect(() => parseAssetId('../../projects')).toThrow()
    for (const path of ['../a.stl', '/a.stl', 'a\\b.stl', 'C:/a.stl', '']) {
      expect(() => parseAssetUpload({ name: 'A', format: 'stl', files: [{ path, bytes: new Uint8Array(1) }] })).toThrow()
    }
  })
  it('takes over only what an asset can change', () => {
    expect(parseAssetChange({ id, unit: 'miles', up: 'z', sha256: 'x', files: [] })).toEqual({ id, up: 'z' })
  })
})

describe('the library on disk', () => {
  let folder = ''
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'jay-assets-'))
  })
  afterEach(() => rm(folder, { recursive: true, force: true }))

  const model = stl([1, 2, 3])
  const original = (id: string): string => join(folder, id, 'original', 'block.stl')
  const upload = (name = 'Block') => ({ name, format: 'stl' as const, files: [file('block.stl', model)] })
  const details = { stats: { size: [1, 2, 3] as [number, number, number], triangles: 12, parts: 1, textures: 0 }, warnings: [], preview: new Uint8Array([0x89, 0x50]) }

  it('keeps an exact, read-only and unreadable copy that survives a restart', async () => {
    const store = await createAssetStore(folder, testSafe(folder))
    const { id } = await store.add(upload())
    expect(store.list().assets).toEqual([])
    await store.finish({ id, ...details })
    expect((await readFile(original(id))).includes(Buffer.from(model.subarray(84, 120)))).toBe(false)
    expect((await store.read(id))[0]?.bytes).toEqual(model)
    expect((await stat(original(id))).mode & 0o222).toBe(0)

    const later = await createAssetStore(folder, testSafe(folder))
    expect(later.list()).toEqual(store.list())
    expect((await later.read(id))[0]?.bytes).toEqual(model)
  })

  it('notices when an original was changed', async () => {
    const store = await createAssetStore(folder, testSafe(folder))
    const { id } = await store.add(upload())
    await store.finish({ id, ...details })
    await chmod(original(id), 0o644)
    await writeFile(original(id), 'something else')
    await expect(store.read(id)).rejects.toThrow('changed or damaged')
    await rm(original(id))
    await expect(store.read(id)).rejects.toThrow('gone')
  })

  it('stores the same files only once, and nothing that is broken', async () => {
    const store = await createAssetStore(folder, testSafe(folder))
    const { id } = await store.add(upload())
    await store.finish({ id, ...details })
    expect(await store.add(upload('Again'))).toMatchObject({ id, known: true })
    await expect(store.add({ name: 'B', format: 'stl', files: [file('b.stl', 'nope')] })).rejects.toThrow()
    expect((await readdir(folder)).toSorted()).toEqual([id, 'index.json'].toSorted())
  })

  it('sorts into folders, and clears up half an import', async () => {
    const store = await createAssetStore(folder, testSafe(folder))
    const { id } = await store.add(upload())
    await store.finish({ id, ...details })
    const draft = await store.add({ name: 'Draft', format: 'stl', files: [file('d.stl', stl([9, 9, 9]))] })
    await store.change({ id, folder: 'Parts', unit: 'cm' })
    expect(store.list()).toMatchObject({ folders: ['Parts'], assets: [{ folder: 'Parts', unit: 'cm' }] })
    await store.setFolders([])
    expect(store.list().assets[0]?.folder).toBe('')

    await createAssetStore(folder, testSafe(folder))
    expect(await readdir(folder)).not.toContain(draft.id)
    await store.remove(id)
    expect(await readdir(folder)).toEqual(['index.json'])
  })

  it('never clears up when the index is damaged', async () => {
    const id = '3f0e1c52-6d1b-4a57-9a55-2f4f3f0a8d11'
    await mkdir(join(folder, id))
    await writeFile(join(folder, 'index.json'), JSON.stringify({ assets: [{ id, name: 5 }] }))
    await createAssetStore(folder, testSafe(folder))
    expect(await readdir(folder)).toContain(id)
  })
})
