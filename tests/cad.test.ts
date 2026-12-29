import { describe, expect, it } from 'vitest'
import { parseDesign, restoreDesign, type CadDesign } from '../src/shared/cad'
import { parseMeshStep } from '../src/shared/engineering'
import { Refusal } from '../src/shared/fields'
import { parseMeshRequest } from '../src/main/engineering/parse'
import { readBodies, readViews } from '../src/main/engineering/results'
import { checkStep } from '../src/main/engineering/steps'

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const box = { id: uuid(10), do: 'extrude', mode: 'add', plane: 'top', distance: 10, profile: { kind: 'rectangle', width: 40, height: 20 } }
const design = (...features: unknown[]): Record<string, unknown> => ({
  id: uuid(1),
  name: 'Plate',
  updatedAt: 1,
  parts: [{ id: uuid(2), name: 'Base', color: '#22d3ee', position: [0, 0, 0], rotation: [0, 0, 0], shown: true, features }]
})
const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'))

describe('CAD designs', () => {
  it('keeps a sound design as it is', () => {
    expect(parseDesign(design(box))).toEqual(design(box))
  })

  it.each([
    ['an unknown feature', { ...box, do: 'python' }],
    ['an unknown field', { ...box, script: 'import os' }],
    ['a formula instead of a number', { ...box, distance: '10*2' }],
    ['a size that is not a number', { ...box, distance: Number.NaN }],
    ['a negative size', { ...box, distance: -5 }],
    ['a field of the wrong profile', { ...box, profile: { kind: 'circle', diameter: 5, width: 3 } }],
    ['a corner that is too round', { ...box, profile: { kind: 'rectangle', width: 40, height: 20, corner: 11 } }],
    ['a path as a source', { id: uuid(3), do: 'body', mode: 'add', source: '../../etc/passwd', index: 0 }],
    ['a head narrower than its hole', { id: uuid(3), do: 'hole', side: 'top', diameter: 5, points: [[0, 0]], head: 'countersink', headDiameter: 4 }],
    ['picked edges without a pick', { id: uuid(3), do: 'fillet', edges: 'picked', size: 1 }],
    ['an inherited name', { id: uuid(3), do: 'constructor' }]
  ])('refuses %s', (_, feature) => {
    expect(() => parseDesign(design(feature))).toThrow(Refusal)
  })

  it('refuses two parts with one id', () => {
    const { parts } = design(box) as unknown as CadDesign
    expect(() => parseDesign({ ...design(box), parts: [...parts, ...parts] })).toThrow(Refusal)
  })

  it('loses only the damaged feature of a saved design', () => {
    expect(restoreDesign(design(box, { id: uuid(3), do: 'nonsense' }))?.parts[0]?.features).toHaveLength(1)
    expect(restoreDesign('nonsense')).toBeNull()
  })
})

describe('mesh steps', () => {
  const stl = (triangles: number, length = 84 + triangles * 50): Uint8Array => {
    const bytes = new Uint8Array(length)
    new DataView(bytes.buffer).setUint32(80, triangles, true)
    return bytes
  }

  it('takes known steps only', () => {
    expect(parseMeshStep({ do: 'hollow', thickness: 2 })).toEqual({ do: 'hollow', thickness: 2 })
    expect(() => parseMeshStep({ do: 'hollow', thickness: 0 })).toThrow(Refusal)
    expect(() => parseMeshStep({ do: 'exec', code: 'x' })).toThrow(Refusal)
    expect(() => parseMeshStep({ do: 'toString' })).toThrow(Refusal)
  })

  it('refuses a model whose length does not fit its triangles', () => {
    const step = { do: 'repair' }
    expect(parseMeshRequest({ step, meshes: [stl(2)] }).meshes).toHaveLength(1)
    expect(() => parseMeshRequest({ step, meshes: [stl(1000, 184)] })).toThrow(Refusal)
    expect(() => parseMeshRequest({ step, meshes: [stl(0)] })).toThrow(Refusal)
    expect(() => parseMeshRequest({ step, meshes: [] })).toThrow(Refusal)
  })
})

describe('STEP files', () => {
  it('knows them by their first and last words', () => {
    expect(() => checkStep(bytesOf('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\n'))).not.toThrow()
    expect(() => checkStep(bytesOf('/* made by */ ISO-10303-21;\nEND-ISO-10303-21;'))).not.toThrow()
    expect(() => checkStep(bytesOf('ISO-10303-21;\nHEADER;'))).toThrow('cut off')
    expect(() => checkStep(bytesOf('solid cube'))).toThrow('isn’t a STEP file')
    expect(() => checkStep(bytesOf('PK\u0003\u0004'))).toThrow('compressed')
  })
})

describe('answers of the CAD engine', () => {
  const answer = (corners: number[], change: object = {}): [Record<string, unknown>, Uint8Array<ArrayBuffer>] => {
    const bytes = new Uint8Array(18 * 4 + corners.length * 4)
    new Uint32Array(bytes.buffer, 36, corners.length).set(corners)
    const face = { kind: 'plane', area: 1, middle: [0, 0, 0], corners: corners.length }
    const part = { id: uuid(2), points: 3, faces: [face], edges: [], volume: 1, area: 1, center: [0, 0, 0], min: [0, 0, 0], max: [1, 1, 1], solids: 1 }
    return [{ lengths: [9, corners.length, 0, 9], parts: [{ ...part, ...change }] }, bytes]
  }

  it('reads bodies that add up', () => {
    expect(readBodies(...answer([0, 1, 2]))[0]?.corners).toEqual(new Uint32Array([0, 1, 2]))
  })
  it('refuses corners that point outside, lengths that lie and numbers that are none', () => {
    expect(() => readBodies(...answer([0, 1, 3]))).toThrow()
    expect(() => readBodies(...answer([0, 1, 2], { points: 2 }))).toThrow()
    expect(() => readBodies(...answer([0, 1, 2], { volume: null }))).toThrow()
    const [result, bytes] = answer([0, 1, 2])
    expect(() => readBodies(result, bytes.slice(0, 40))).toThrow()
    new Float32Array(bytes.buffer, 0, 9)[4] = Number.NaN
    expect(() => readBodies(result, bytes)).toThrow()
  })
  it('refuses a drawing with a broken point', () => {
    const view = { name: 'front', visible: [[[0, 0], [1, 1]]], hidden: [], circles: [], min: [0, 0], max: [1, 1] }
    expect(readViews({ views: [view] })).toHaveLength(1)
    expect(() => readViews({ views: [{ ...view, visible: [[[0]]] }] })).toThrow()
  })
})
