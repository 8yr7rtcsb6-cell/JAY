import type { CadDesign, Feature } from '../src/shared/cad'

export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const design = (...parts: Feature[][]): CadDesign => ({
  id: uuid(1),
  name: 'Test',
  updatedAt: 0,
  parts: parts.map((features, index) => ({
    id: uuid(100 + index),
    name: `Part ${index}`,
    color: '#22d3ee',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    shown: true,
    features
  }))
})
export const box = (width: number, height: number, distance: number): Feature => ({
  id: uuid(10),
  do: 'extrude',
  mode: 'add',
  plane: 'top',
  distance,
  profile: { kind: 'rectangle', width, height }
})
type Bare<F> = F extends Feature ? Omit<F, 'id'> : never
export const step = (feature: Bare<Feature>): Feature => ({ id: uuid(11), ...feature }) as Feature
export const hole = step({ do: 'hole', side: 'top', diameter: 6, points: [[0, 0]] })
