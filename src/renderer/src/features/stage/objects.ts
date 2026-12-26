import {
  Color,
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry
} from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { readCoreColours, token } from '@/lib/look'
import { SHAPE_KINDS, type Material, type ObjectKind, type ShapeKind } from '@shared/scene'
import { FINISHES } from '@shared/workspace'

const TAU = Math.PI * 2

/** Selected, and pointed at by a hand. */
export const GLOW_COLORS = { selected: 'cyan', hover: 'ink' } as const
export const AXIS_COLORS = { x: 0xff4d5e, y: 0x4dff88, z: 0x5b8cff }
/** The two lines through the middle, and the others. */
export const gridColors = (): [string, string] => {
  const deep = new Color(`rgb(${readCoreColours().deep.replaceAll(' ', ', ')})`)
  return [token('cyan'), deep.lerp(new Color(token('line')), 0.3).getStyle()]
}
export const OBJECT_COLORS = ['#38e1ff', '#5b8cff', '#dce9f8', '#ffb65c', '#7be0b0', '#c49bff']

function tube(): BufferGeometry {
  const ring = new Shape().absarc(0, 0, 12, 0, TAU)
  ring.holes.push(new Path().absarc(0, 0, 8, 0, TAU, true))
  return upright(new ExtrudeGeometry(ring, { depth: 20, bevelEnabled: false, curveSegments: 48 }))
}

function gear(): BufferGeometry {
  const teeth = 12
  const outline = new Shape()
  for (let tooth = 0; tooth < teeth; tooth++) {
    const corners: [turn: number, radius: number][] = [
      [0, 11.5],
      [0.18, 15],
      [0.42, 15],
      [0.6, 11.5]
    ]
    for (const [turn, radius] of corners) {
      const angle = ((tooth + turn) / teeth) * TAU
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius
      if (tooth === 0 && turn === 0) outline.moveTo(x, y)
      else outline.lineTo(x, y)
    }
  }
  outline.closePath()
  outline.holes.push(new Path().absarc(0, 0, 4, 0, TAU, true))
  return upright(new ExtrudeGeometry(outline, { depth: 8, bevelEnabled: false, curveSegments: 32 }))
}

/** Extrusions grow along Z. Centre them and stand them on the Y axis. */
function upright(geometry: BufferGeometry): BufferGeometry {
  return geometry.center().rotateX(-Math.PI / 2)
}

/** Flat sides with sharp edges. Three.js shades round bodies smoothly, also with only a few sides. */
function faceted(geometry: BufferGeometry): BufferGeometry {
  const flat = geometry.toNonIndexed()
  flat.computeVertexNormals()
  return mergeVertices(flat)
}

function wedge(): BufferGeometry {
  const side = new Shape().moveTo(0, 0).lineTo(24, 0).lineTo(24, 16).closePath()
  return new ExtrudeGeometry(side, { depth: 20, bevelEnabled: false }).center()
}

function dome(): BufferGeometry {
  const top = new SphereGeometry(14, 48, 16, 0, TAU, 0, Math.PI / 2)
  const floor = new CircleGeometry(14, 48).rotateX(Math.PI / 2)
  return mergeGeometries([top, floor])
}

interface ShapeInfo {
  label: string
  /** Height of the centre when the object rests on the grid. */
  restHeight: number
  build: () => BufferGeometry
}

/** The object library. Sizes are in millimetres. */
export const SHAPE_INFO: Record<ShapeKind, ShapeInfo> = {
  box: { label: 'Box', restHeight: 10, build: () => new BoxGeometry(20, 20, 20) },
  sphere: { label: 'Sphere', restHeight: 12, build: () => new SphereGeometry(12, 48, 32) },
  cylinder: {
    label: 'Cylinder',
    restHeight: 10,
    build: () => new CylinderGeometry(10, 10, 20, 48)
  },
  cone: { label: 'Cone', restHeight: 12, build: () => new ConeGeometry(11, 24, 48) },
  pyramid: {
    label: 'Pyramid',
    restHeight: 10,
    build: () => faceted(new ConeGeometry(16, 20, 4).rotateY(Math.PI / 4))
  },
  wedge: { label: 'Wedge', restHeight: 8, build: wedge },
  prism: {
    label: 'Hexagon',
    restHeight: 8,
    build: () => faceted(new CylinderGeometry(12, 12, 16, 6))
  },
  dome: { label: 'Dome', restHeight: 0, build: dome },
  capsule: { label: 'Capsule', restHeight: 15, build: () => new CapsuleGeometry(8, 14, 16, 40) },
  torus: {
    label: 'Ring',
    restHeight: 4,
    build: () => new TorusGeometry(11, 4, 24, 64).rotateX(Math.PI / 2)
  },
  tube: { label: 'Tube', restHeight: 10, build: tube },
  gear: { label: 'Gear', restHeight: 4, build: gear }
}

export const LAMP_HEIGHT = 45

export function labelOf(kind: ObjectKind): string {
  if (kind === 'lamp') return 'Lamp'
  if (kind === 'mesh') return 'Model'
  return kind === 'group' ? 'Group' : SHAPE_INFO[kind].label
}

export const isShape = (kind: ObjectKind): kind is ShapeKind => SHAPE_KINDS.some((entry) => entry === kind)

/** The stand-in for a model that can't be opened. */
export const MISSING_COLOR = '#ffb65c'

/** Whether an object has a surface, and so a material and a size. */
export const isSolid = (kind: ObjectKind): boolean => isShape(kind) || kind === 'mesh'

/** Starting points for a material. The colour stays as it is. */
export const FINISH_CHOICES: { label: string; material: Partial<Material> }[] = [
  { label: 'Matte', material: FINISHES.matte },
  { label: 'Plastic', material: FINISHES.plastic },
  { label: 'Metal', material: FINISHES.metal },
  { label: 'Glass', material: FINISHES.glass }
]

/** Shared between objects of the same kind and kept for the app's lifetime. */
function remember<T>(build: (kind: ShapeKind) => T): (kind: ShapeKind) => T {
  const cache = new Map<ShapeKind, T>()
  return (kind) => {
    const known = cache.get(kind)
    if (known) return known
    const made = build(kind)
    cache.set(kind, made)
    return made
  }
}

export const BULB: BufferGeometry = new SphereGeometry(3, 24, 16)

export const geometryFor = remember((kind) => SHAPE_INFO[kind].build())
export const edgesFor = remember((kind): BufferGeometry => new EdgesGeometry(geometryFor(kind), 25))
