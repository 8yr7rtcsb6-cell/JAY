import {
  AmbientLight, Box3, Box3Helper, BufferAttribute, BufferGeometry, Color, EllipseCurve, GridHelper, Group, Line, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, PerspectiveCamera, Scene, SphereGeometry, Vector3, WebGLRenderer
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Machine, ToolPath } from '@shared/forge'
import { pixelRatio, quality, token } from '@/lib/look'
import { layerAt, lastUpTo, type PathPlace } from '@/lib/toolPath'
import { trustShaders } from '@/lib/webgl'

export interface PathViewer {
  show: (path: ToolPath | null, machine: Pick<Machine, 'kind' | 'size'>) => void
  /** Draws everything up to here. */
  at: (place: PathPlace) => void
  /** Whether moves without work are drawn too. */
  moves: (shown: boolean) => void
  look: (what: 'part' | 'machine') => void
  dispose: () => void
}


/** The lines of one kind, as pairs of points. They're in order, so a part of them is a range. */
function linesOf(path: ToolPath, kind: number): Uint32Array<ArrayBuffer> {
  let count = 0
  for (let point = 1; point < path.work.length; point++) if (path.work[point] === kind) count++
  const index = new Uint32Array(count * 2)
  let at = 0
  for (let point = 1; point < path.work.length; point++) {
    if (path.work[point] !== kind) continue
    index[at++] = point - 1
    index[at++] = point
  }
  return index
}
/** How many entries of `index` belong to points up to this one. */
function entriesUpTo(index: Uint32Array, point: number): number {
  if (index.length === 0) return 0
  let [low, high] = [0, index.length / 2]
  while (low < high) {
    const middle = (low + high) >> 1
    if ((index[middle * 2 + 1] ?? 0) <= point) low = middle + 1
    else high = middle
  }
  return low * 2
}

/** The path of the tool inside the machine, as far as it has come. */
export function createPathViewer(canvas: HTMLCanvasElement): PathViewer {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: quality().smooth })
  trustShaders(renderer)
  renderer.setPixelRatio(pixelRatio())
  const camera = new PerspectiveCamera(35, 1, 1, 10_000)
  camera.up.set(0, 0, 1)
  const orbit = new OrbitControls(camera, canvas)
  orbit.zoomToCursor = true

  const scene = new Scene()
  const frame = new Group()
  const drawing = new Group()
  scene.add(new AmbientLight('#ffffff', 2), frame, drawing)

  const cyan = new Color(token('cyan'))
  const line = (color: string | Color, opacity: number): LineBasicMaterial => new LineBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 })
  const materials = {
    done: line(cyan.clone().multiplyScalar(0.45), 1),
    fresh: line(cyan, 1),
    ahead: line(token('mute'), 0.16),
    travel: line(token('mute'), 0.55),
    edge: line(token('line'), 1)
  }
  const tool = new Mesh(new SphereGeometry(1, 20, 14), new MeshBasicMaterial({ color: token('ink') }))
  scene.add(tool)

  let path: ToolPath | null = null
  let index = { work: new Uint32Array(), travel: new Uint32Array() }
  let parts: Record<'done' | 'fresh' | 'ahead' | 'travel', LineSegments> | null = null
  let travels = false
  let last: PathPlace = { index: 0, part: 0 }
  let whole = new Box3()
  let part = new Box3()
  let waiting = 0

  const draw = (): void => {
    waiting = 0
    // The tool stays a small dot, however far away the view is.
    tool.scale.setScalar(camera.position.distanceTo(tool.position) * 0.006)
    renderer.render(scene, camera)
  }
  const redraw = (): void => {
    waiting ||= requestAnimationFrame(draw)
  }
  orbit.addEventListener('change', redraw)

  const release = (): void => {
    if (parts) for (const { geometry } of Object.values(parts)) geometry.dispose()
    drawing.clear()
    parts = null
  }
  const releaseFrame = (): void => {
    for (const child of frame.children) if (child instanceof GridHelper || child instanceof Line || child instanceof Box3Helper) child.geometry.dispose()
    frame.clear()
  }
  const lookAt = (box: Box3): void => {
    const size = Math.max(5, box.getSize(new Vector3()).length() / 2)
    box.getCenter(orbit.target)
    camera.near = size / 100
    camera.far = size * 100
    const away = size / Math.sin((Math.min(camera.fov, camera.fov * camera.aspect) / 2) * (Math.PI / 180))
    camera.position.copy(orbit.target).add(new Vector3(0.45, -1, 0.75).setLength(away * 1.02))
    camera.updateProjectionMatrix()
    orbit.update()
    redraw()
  }

  const place: PathViewer['at'] = (next) => {
    last = next
    if (!path || !parts) return
    const { index: point, part: share } = next
    // The layer it is working on is bright, or the last stretch where there are no layers.
    const layer = layerAt(path, point)
    const total = path.times[path.times.length - 1] ?? 0
    const from = layer > 0 ? (path.layers[layer - 1] ?? 0) - 1 : lastUpTo(path.times, (path.times[point] ?? 0) - total * 0.04)
    const [old, now] = [entriesUpTo(index.work, from), entriesUpTo(index.work, point)]
    parts.done.geometry.setDrawRange(0, old)
    parts.fresh.geometry.setDrawRange(old, now - old)
    parts.ahead.geometry.setDrawRange(now, Infinity)
    parts.travel.geometry.setDrawRange(0, travels ? entriesUpTo(index.travel, point) : 0)
    const at = (axis: number): number => {
      const start = path?.points[point * 3 + axis] ?? 0
      return start + ((path?.points[point * 3 + 3 + axis] ?? start) - start) * share
    }
    tool.position.set(at(0), at(1), at(2))
    redraw()
  }

  let sized = false
  const resize = new ResizeObserver(() => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight]
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    if (!sized) lookAt(part.isEmpty() ? whole : part)
    sized = true
    redraw()
  })
  resize.observe(canvas)

  return {
    show(next, { kind, size: [width, depth, height] }) {
      release()
      releaseFrame()
      path = next
      whole =
        kind === 'arm'
          ? new Box3(new Vector3(-width, -width, 0), new Vector3(width, width, width / 2))
          : new Box3(new Vector3(0, 0, kind === 'cnc' ? -height : 0), new Vector3(width, depth, kind === 'cnc' ? 0 : height))
      if (kind === 'arm') {
        const circle = new EllipseCurve(0, 0, width, width).getPoints(96).map(({ x, y }) => new Vector3(x, y, 0))
        frame.add(new Line(new BufferGeometry().setFromPoints(circle), materials.edge))
      } else frame.add(new Box3Helper(whole, new Color(token('line'))))
      const longest = Math.max(width, depth) * (kind === 'arm' ? 2 : 1)
      const step = 10 ** Math.max(1, Math.round(Math.log10(longest / 20)))
      const grid = new GridHelper(Math.ceil(longest / step / 2) * step * 2, Math.ceil(longest / step / 2) * 2, token('line'), token('raised'))
      grid.rotation.x = Math.PI / 2
      grid.position.set(kind === 'arm' ? 0 : width / 2, kind === 'arm' ? 0 : depth / 2, whole.min.z - 0.05)
      frame.add(grid)

      part = new Box3()
      tool.visible = next !== null
      if (next) {
        const points = new BufferAttribute(next.points, 3)
        index = { work: linesOf(next, 1), travel: linesOf(next, 0) }
        const segments = (entries: Uint32Array, material: LineBasicMaterial): LineSegments => {
          const geometry = new BufferGeometry().setAttribute('position', points).setIndex(new BufferAttribute(entries, 1))
          const made = new LineSegments(geometry, material)
          // Its place never changes, and working out a boundary for a long path takes a while.
          made.frustumCulled = false
          drawing.add(made)
          return made
        }
        parts = {
          ahead: segments(index.work, materials.ahead),
          travel: segments(index.travel, materials.travel),
          done: segments(index.work, materials.done),
          fresh: segments(index.work, materials.fresh)
        }
        const point = new Vector3()
        for (const at of index.work) part.expandByPoint(point.fromBufferAttribute(points, at))
        place(last)
      }
      if (sized) lookAt(part.isEmpty() ? whole : part)
      redraw()
    },
    at: place,
    moves(shown) {
      travels = shown
      place(last)
    },
    look: (what) => lookAt(what === 'part' && !part.isEmpty() ? part : whole),
    dispose() {
      cancelAnimationFrame(waiting)
      resize.disconnect()
      orbit.dispose()
      release()
      releaseFrame()
      for (const material of Object.values(materials)) material.dispose()
      tool.geometry.dispose()
      tool.material.dispose()
      renderer.dispose()
    }
  }
}
