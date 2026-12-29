import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, DirectionalLight, GridHelper, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, type Intersection, type Object3D
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh'
import type { CadBody, Shifts } from '@shared/cad'
import type { Vec3 } from '@shared/scene'
import { pixelRatio, quality, token } from '@/lib/look'
import type { Picked } from '@/lib/cad/place'
import { edgePoints, faceGeometry, geometryOfBody } from '@/lib/cad/shape'
import { trustShaders } from '@/lib/webgl'

/** Straight views without perspective, so equal lengths look equal. */
export const LOOKS = {
  iso: { label: '3D', from: [1, -1.2, 0.9] },
  front: { label: 'Front', from: [0, -1, 0] },
  right: { label: 'Right', from: [1, 0, 0] },
  top: { label: 'Top', from: [0, 0, 1] }
} as const
export type Look = keyof typeof LOOKS

export interface Viewer {
  show: (bodies: CadBody[], colorOf: (id: string) => string) => void
  recolor: (colorOf: (id: string) => string) => void
  shift: (shifts: Shifts) => void
  mark: (picks: Picked[], line: { from: Vec3; to: Vec3 } | null) => void
  look: (look: Look) => void
  frame: () => void
  dispose: () => void
}

/** Pixels around an edge that still count as being on it. */
const REACH = 6

interface Drawn {
  body: CadBody
  group: Group
  mesh: Mesh<BufferGeometry, MeshStandardMaterial[]>
  lines: LineSegments
  /** Which face each triangle belongs to, and which edge each line piece belongs to. */
  faceOf: Uint32Array
  edgeOf: number[]
}

/** Lines across a cut face, as on a drawing. They stay the same size when zooming. */
function cutMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.8, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n if (mod(gl_FragCoord.x + gl_FragCoord.y, 12.0) < 2.5) diffuseColor.rgb *= 0.3;'
    )
  }
  return material
}

function drawBody(body: CadBody, line: LineBasicMaterial): Drawn {
  const geometry = geometryOfBody(body)
  const faceOf = new Uint32Array(body.corners.length / 3)
  let corner = 0
  for (const [index, { corners, cut }] of body.faces.entries()) {
    faceOf.fill(index, corner / 3, (corner + corners) / 3)
    if (corners > 0) geometry.addGroup(corner, corners, cut ? 1 : 0)
    corner += corners
  }
  // It keeps the order of the triangles, which say what face they belong to.
  geometry.boundsTree = new MeshBVH(geometry, { indirect: true })
  const mesh = new Mesh(geometry, [
    new MeshStandardMaterial({ roughness: 0.55, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    cutMaterial()
  ])
  mesh.raycast = acceleratedRaycast

  const pieces: number[] = []
  const edgeOf: number[] = []
  let at = 0
  for (const [index, { points }] of body.edges.entries()) {
    for (let step = 0; step < points - 1; step++) {
      for (let value = 0; value < 6; value++) pieces.push(body.lines[(at + step) * 3 + value] ?? 0)
      edgeOf.push(index)
    }
    at += points
  }
  const lineGeometry = new BufferGeometry()
  lineGeometry.setAttribute('position', new BufferAttribute(new Float32Array(pieces), 3))
  const lines = new LineSegments(lineGeometry, line)
  const group = new Group().add(mesh, lines)
  return { body, group, mesh, lines, faceOf, edgeOf }
}


export function createViewer(canvas: HTMLCanvasElement, onPick: (picked: Picked | null, more: boolean) => void): Viewer {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: quality().smooth })
  trustShaders(renderer)
  renderer.setPixelRatio(pixelRatio())
  const camera = new OrthographicCamera(-1, 1, 1, -1, -1000, 1000)
  camera.up.set(0, 0, 1)
  const orbit = new OrbitControls(camera, canvas)
  orbit.zoomToCursor = true

  const scene = new Scene()
  const sun = new DirectionalLight('#ffffff', 2.4)
  const back = new DirectionalLight('#8fb7ff', 0.9)
  scene.add(new AmbientLight('#ffffff', 1.2), sun, sun.target, back, back.target)
  const grid = new Group()
  const model = new Group()
  const marks = new Group()
  const hover = new Group()
  scene.add(grid, model, marks, hover)

  const cyan = token('cyan')
  const lineMaterial = new LineBasicMaterial({ color: token('abyss') })
  const faceMark = new MeshBasicMaterial({ color: cyan, transparent: true, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -1 })
  const faceHover = faceMark.clone()
  faceHover.opacity = 0.22
  const edgeMark = new LineMaterial({ color: cyan, linewidth: 4 })
  const edgeHover = new LineMaterial({ color: cyan, linewidth: 2.5 })
  const distanceMark = new LineMaterial({ color: token('ink'), linewidth: 2.5, dashed: true, dashSize: 1, gapSize: 0.6, depthTest: false })

  let drawn: Drawn[] = []
  let shifts: Shifts = {}
  let radius = 50
  let waiting = 0

  const draw = (): void => {
    waiting = 0
    // The light comes along, so whatever faces the user is bright.
    const eye = camera.position.clone().sub(orbit.target).normalize()
    const side = new Vector3().crossVectors(camera.up, eye).normalize()
    sun.target.position.copy(orbit.target)
    sun.position.copy(orbit.target).add(eye.clone().add(side.clone().multiplyScalar(-0.5)).add(new Vector3(0, 0, 0.6)))
    back.target.position.copy(orbit.target)
    back.position.copy(orbit.target).sub(eye).add(new Vector3(0, 0, 0.3))
    renderer.render(scene, camera)
  }
  const redraw = (): void => {
    waiting ||= requestAnimationFrame(draw)
  }

  const boxNow = (): Box3 => {
    const box = new Box3()
    for (const { body, group } of drawn) box.union(new Box3(new Vector3(...body.min), new Vector3(...body.max)).translate(group.position))
    return box
  }
  const fitZoom = (): void => {
    // In the model's own directions the box would be too generous for a straight view.
    const box = boxNow()
    if (box.isEmpty()) return
    camera.updateMatrixWorld()
    const seen = box.clone().applyMatrix4(camera.matrixWorldInverse).getSize(new Vector3())
    const [width, height] = [camera.right - camera.left, camera.top - camera.bottom]
    camera.zoom = Math.min(width / Math.max(seen.x, 1e-3), height / Math.max(seen.y, 1e-3)) * 0.72
    camera.updateProjectionMatrix()
  }
  const aim = (from: Vector3): void => {
    const box = boxNow()
    if (box.isEmpty()) box.set(new Vector3(-30, -30, 0), new Vector3(30, 30, 20))
    radius = Math.max(1, box.getSize(new Vector3()).length() / 2)
    box.getCenter(orbit.target)
    // Straight down has no "up" to go by, so it leans over by a hair.
    if (Math.abs(from.clone().normalize().z) > 0.999) from.y -= 1e-3
    camera.near = -radius * 40
    camera.far = radius * 40
    camera.position.copy(orbit.target).add(from.setLength(radius * 4))
    camera.lookAt(orbit.target)
    fitZoom()
    orbit.update()
    redraw()
  }
  const drawGrid = (): void => {
    const box = boxNow()
    const size = box.isEmpty() ? 100 : box.getSize(new Vector3()).length()
    // Squares of 1, 10 or 100 millimetres.
    const step = 10 ** Math.max(0, Math.round(Math.log10(size / 12)))
    const count = Math.ceil((size * 1.6) / step / 2) * 2
    for (const old of grid.children) if (old instanceof GridHelper) old.dispose()
    grid.clear()
    const lines = new GridHelper(count * step, count, token('mute'), token('line'))
    lines.rotation.x = Math.PI / 2
    const middle = box.isEmpty() ? new Vector3() : box.getCenter(new Vector3())
    lines.position.set(Math.round(middle.x / step) * step, Math.round(middle.y / step) * step, 0)
    grid.add(lines)
  }

  const empty = (group: Object3D): void => {
    for (const child of group.children) if (child instanceof Mesh || child instanceof LineSegments2) (child.geometry as BufferGeometry).dispose()
    group.clear()
  }
  const thick = (points: ArrayLike<number>, material: LineMaterial): LineSegments2 => {
    const pieces: number[] = []
    for (let at = 0; at + 5 < points.length; at += 3) for (let value = 0; value < 6; value++) pieces.push(points[at + value] ?? 0)
    return new LineSegments2(new LineSegmentsGeometry().setPositions(pieces), material)
  }
  const highlight = (into: Group, { part, kind, index }: Pick<Picked, 'part' | 'kind' | 'index'>, face: MeshBasicMaterial, edge: LineMaterial): void => {
    const entry = drawn.find(({ body }) => body.id === part)
    if (!entry) return
    const made = kind === 'face' ? new Mesh(faceGeometry(entry.body, index), face) : thick(edgePoints(entry.body, index), edge)
    made.position.copy(entry.group.position)
    into.add(made)
  }

  const ray = new Raycaster()
  ray.firstHitOnly = true
  const under = (event: PointerEvent): Picked | null => {
    const { left, top, width, height } = canvas.getBoundingClientRect()
    const pointer = new Vector2(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2)
    ray.setFromCamera(pointer, camera)
    const pixel = (camera.right - camera.left) / camera.zoom / width
    ray.params.Line.threshold = pixel * REACH
    let face: { hit: Intersection; entry: Drawn } | null = null
    let edge: { hit: Intersection; entry: Drawn; gap: number } | null = null
    for (const entry of drawn) {
      const [hit] = ray.intersectObject(entry.mesh, false)
      if (hit && (!face || hit.distance < face.hit.distance)) face = { hit, entry }
    }
    for (const entry of drawn) {
      for (const hit of ray.intersectObject(entry.lines, false)) {
        // An edge behind a face can't be seen, so it can't be meant.
        if (face && hit.distance > face.hit.distance + pixel * REACH * 2) continue
        const gap = ray.ray.distanceToPoint(hit.point)
        if (!edge || gap < edge.gap) edge = { hit, entry, gap }
      }
    }
    if (edge) {
      const index = edge.entry.edgeOf[(edge.hit.index ?? 0) / 2]
      const facts = index === undefined ? undefined : edge.entry.body.edges[index]
      if (index !== undefined && facts) return { part: edge.entry.body.id, kind: 'edge', index, facts }
    }
    if (face) {
      const index = face.entry.faceOf[face.hit.faceIndex ?? 0]
      const facts = index === undefined ? undefined : face.entry.body.faces[index]
      if (index !== undefined && facts) return { part: face.entry.body.id, kind: 'face', index, facts }
    }
    return null
  }

  let pressed: { x: number; y: number } | null = null
  let last: PointerEvent | null = null
  let looking = 0
  const showHover = (): void => {
    looking = 0
    const target = last && !pressed ? under(last) : null
    empty(hover)
    if (target) highlight(hover, target, faceHover, edgeHover)
    canvas.style.cursor = target ? 'pointer' : 'grab'
    redraw()
  }
  const onMove = (event: PointerEvent): void => {
    last = event
    looking ||= requestAnimationFrame(showHover)
  }
  const onLeave = (): void => {
    last = null
    looking ||= requestAnimationFrame(showHover)
  }
  const onDown = (event: PointerEvent): void => {
    pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null
  }
  const onUp = (event: PointerEvent): void => {
    const start = pressed
    pressed = null
    // Further than this it was a turn of the view.
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    onPick(under(event), event.shiftKey || event.ctrlKey || event.metaKey)
  }
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointerup', onUp)
  orbit.addEventListener('change', redraw)

  const resize = new ResizeObserver(() => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight]
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    const before = camera.top
    camera.top = 100
    camera.bottom = -100
    camera.right = (100 * width) / height
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    // The first size it gets.
    if (before === 1) aim(new Vector3(...LOOKS.iso.from))
    redraw()
  })
  resize.observe(canvas)

  const recolor: Viewer['recolor'] = (colorOf) => {
    for (const { body, mesh } of drawn) for (const material of mesh.material) material.color.set(colorOf(body.id))
    redraw()
  }
  const release = (): void => {
    for (const { mesh, lines } of drawn) {
      mesh.geometry.dispose()
      lines.geometry.dispose()
      for (const material of mesh.material) material.dispose()
    }
    model.clear()
    empty(marks)
    empty(hover)
  }
  const shift: Viewer['shift'] = (next) => {
    shifts = next
    for (const { body, group } of drawn) group.position.set(...(shifts[body.id] ?? [0, 0, 0]))
    // The floor stays below everything, also below parts that are pulled down.
    const box = boxNow()
    if (!box.isEmpty()) grid.position.z = Math.min(0, box.min.z) - box.getSize(new Vector3()).length() * 0.0015
    redraw()
  }

  return {
    show(bodies, colorOf) {
      const first = drawn.length === 0
      release()
      drawn = bodies.map((body) => drawBody(body, lineMaterial))
      for (const { group } of drawn) model.add(group)
      shift(shifts)
      recolor(colorOf)
      drawGrid()
      const size = boxNow().getSize(new Vector3()).length() / 2
      // The user's own view stays, unless the model no longer has anything to do with it.
      if (drawn.length > 0 && (first || size > radius * 2.5 || size < radius / 2.5)) aim(camera.position.clone().sub(orbit.target))
    },
    recolor,
    shift,
    mark(picks, line) {
      empty(marks)
      for (const picked of picks) highlight(marks, picked, faceMark, edgeMark)
      if (line) {
        const made = thick([...line.from, ...line.to], distanceMark)
        const length = new Vector3(...line.from).distanceTo(new Vector3(...line.to))
        distanceMark.dashSize = Math.max(length / 30, radius / 100)
        distanceMark.gapSize = distanceMark.dashSize * 0.6
        made.computeLineDistances()
        made.renderOrder = 2
        marks.add(made)
      }
      redraw()
    },
    look: (look) => aim(new Vector3(...LOOKS[look].from)),
    frame: () => aim(camera.position.clone().sub(orbit.target)),
    dispose() {
      cancelAnimationFrame(waiting)
      cancelAnimationFrame(looking)
      resize.disconnect()
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      orbit.dispose()
      release()
      for (const material of [lineMaterial, faceMark, faceHover, edgeMark, edgeHover, distanceMark]) material.dispose()
      renderer.dispose()
    }
  }
}
