import type { Cut, DrawnView, Point, ViewName } from '@shared/cad'
import { cutOpen, isCutFace, type Shown } from './design'
import { sharpEdges } from './rounding'
import { skinOf } from './skin'
import { edgeKey, type Solid } from './solid'
import { Finder, Tree } from './tree'
import { boxAround, dot, mix, nth, unit, vec, type Vec } from './vec'

/** Drawings: what is seen from one side, with everything behind something else drawn as hidden. */

interface Looking {
  right: Vec
  up: Vec
  /** Towards the viewer. */
  out: Vec
}
const LOOKS = {
  front: { right: vec(1, 0, 0), up: vec(0, 0, 1), out: vec(0, -1, 0) },
  back: { right: vec(-1, 0, 0), up: vec(0, 0, 1), out: vec(0, 1, 0) },
  top: { right: vec(1, 0, 0), up: vec(0, 1, 0), out: vec(0, 0, 1) },
  bottom: { right: vec(1, 0, 0), up: vec(0, -1, 0), out: vec(0, 0, -1) },
  right: { right: vec(0, 1, 0), up: vec(0, 0, 1), out: vec(1, 0, 0) },
  left: { right: vec(0, -1, 0), up: vec(0, 0, 1), out: vec(-1, 0, 0) },
  iso: { right: unit(vec(1, 1, 0)), up: unit(vec(-1, 1, 2)), out: unit(vec(1, -1, 1)) }
} satisfies Record<string, Looking>
type Name = keyof typeof LOOKS

/** Closer than this on paper is the same line. */
const SAME = 1e-3

export function drawing(shown: readonly Shown[], names: readonly ViewName[], cut: Cut | null, pause: () => void): DrawnView[] {
  const scenes = sceneOf(shown)
  const views = names.map((name) => {
    pause()
    return { name, ...view(scenes, LOOKS[name === 'section' ? 'front' : name]) }
  })
  if (!cut) return views.map((entry) => ({ ...entry, hatched: [] }))
  const opened = cutOpen(shown, cut)
  // Seen from the side that was taken away.
  const from: Name = ({ x: ['right', 'left'], y: ['back', 'front'], z: ['top', 'bottom'] } as const)[cut.axis][cut.flip ? 1 : 0]
  pause()
  const section = view(sceneOf(opened), LOOKS[from])
  const hatched = opened.flatMap(({ part, solid }) =>
    solid.facets
      .filter((facet) => facet.surface.kind === 'plane' && isCutFace(facet, cut))
      .map(({ loops }) => ({ part: part.id, loops: loops.map((loop) => loop.map((id) => onPaper(LOOKS[from], nth(solid.points, id)))) }))
  )
  return [...views.map((entry) => ({ ...entry, hatched: [] })), { name: 'section', ...section, hidden: [], hatched }]
}

const round = (value: number): number => Math.round(value * 1e4) / 1e4 + 0
const onPaper = ({ right, up }: Looking, p: Vec): Point => [round(dot(right, p)), round(dot(up, p))]

interface Scene {
  solid: Solid
  finder: Finder
  /** Edges with a corner, as corners of the body. */
  sharp: number[][]
  /** Sides inside a round face or between two smooth ones. They count where the body turns away from the viewer. */
  smooth: { a: number; b: number; left: Vec; right: Vec }[]
  circles: { center: Vec; axis: Vec; radius: number }[]
}

function sceneOf(shown: readonly Shown[]): Scene[] {
  return shown.map(({ solid }) => {
    const skin = skinOf(solid)
    const corners = sharpEdges(skin)
    const taken = new Set<number>()
    const sharp = corners.map(({ edge: { ids, closed } }) => {
      const line = closed ? [...ids, nth(ids, 0)] : [...ids]
      for (let i = 0; i + 1 < line.length; i++) taken.add(edgeKey(nth(line, i), nth(line, i + 1)))
      return line
    })
    const sides = new Map<number, { a: number; b: number; normal: Vec }>()
    const smooth: Scene['smooth'] = []
    for (const { loops, normal } of solid.facets) {
      for (const loop of loops) {
        loop.forEach((a, i) => {
          const b = nth(loop, (i + 1) % loop.length)
          const key = edgeKey(a, b)
          if (taken.has(key)) return
          const other = sides.get(key)
          if (other) smooth.push({ a, b, left: other.normal, right: normal })
          else sides.set(key, { a, b, normal })
        })
      }
    }
    const circles = corners.flatMap(({ edge, line }) => (edge.closed && line.kind === 'circle' ? [{ center: line.center, axis: line.direction, radius: line.radius }] : []))
    return { solid, finder: new Finder(solid), sharp, smooth, circles }
  })
}

function view(scenes: readonly Scene[], look: Looking): Pick<DrawnView, 'visible' | 'hidden' | 'circles' | 'min' | 'max'> {
  const { right, up, out } = look
  // Every line as it lies in space, and flat on paper.
  const lines: Vec[][] = []
  for (const { solid, sharp, smooth } of scenes) {
    for (const ids of sharp) lines.push(ids.map((id) => nth(solid.points, id)))
    for (const { a, b, left, right: other } of smooth) {
      const [p, q] = [dot(left, out), dot(other, out)]
      if (p > 1e-9 !== q > 1e-9) lines.push([nth(solid.points, a), nth(solid.points, b)])
    }
  }
  const flat = (p: Vec): Vec => vec(dot(right, p), dot(up, p), 0)
  const pieces = lines.flatMap((line, at) =>
    line.slice(1).map((to, i) => ({ line: at, from: nth(line, i), to, a: flat(nth(line, i)), b: flat(to) }))
  )
  const tree = new Tree(pieces.map(({ a, b }) => boxAround([a, b])))
  const long = scenes.reduce((most, { finder: { tree: { boxes } } }) => boxes.reduce((far, { high }) => Math.max(far, dot(high, high)), most), 1)
  const least = Math.sqrt(long) * 1e-6 + 1e-3
  const isHidden = (p: Vec): boolean => scenes.some(({ finder }) => finder.first(p, out, least) !== null)

  const drawn = { visible: new Map<string, { line: number; a: Vec; b: Vec }>(), hidden: new Map<string, { line: number; a: Vec; b: Vec }>() }
  for (const [index, { line, from, to, a, b }] of pieces.entries()) {
    const [u, v] = [b.x - a.x, b.y - a.y]
    const length = Math.hypot(u, v)
    // Seen from its end a line is a dot.
    if (length < SAME) continue
    // Something can only start to hide it where another line crosses.
    const stops = [0, 1]
    tree.near(nth(tree.boxes, index), (other) => {
      if (other === index) return
      const { a: c, b: d } = nth(pieces, other)
      const [s, t] = [d.x - c.x, d.y - c.y]
      const cross = u * t - v * s
      if (Math.abs(cross) > 1e-9 * length * Math.hypot(s, t)) {
        const k = ((c.x - a.x) * t - (c.y - a.y) * s) / cross
        if (k > 0 && k < 1) stops.push(k)
        return
      }
      for (const { x, y } of [c, d]) {
        const k = ((x - a.x) * u + (y - a.y) * v) / (length * length)
        if (k > 0 && k < 1) stops.push(k)
      }
    })
    stops.sort((x, y) => x - y)
    let start = 0
    let last: boolean | null = null
    const put = (end: number, hidden: boolean): void => {
      if ((end - start) * length < SAME) return
      const piece = { line, a: mix(a, b, start), b: mix(a, b, end) }
      const ends = [piece.a, piece.b].map(({ x, y }) => `${Math.round(x / SAME)},${Math.round(y / SAME)}`).sort()
      const key = ends.join(' ')
      const group = drawn[hidden ? 'hidden' : 'visible']
      if (!group.has(key)) group.set(key, piece)
    }
    for (let i = 1; i < stops.length; i++) {
      const [k, end] = [nth(stops, i - 1), nth(stops, i)]
      if ((end - k) * length < SAME / 10) continue
      const hidden = isHidden(mix(from, to, (k + end) / 2))
      if (last !== null && hidden !== last) {
        put(k, last)
        start = k
      }
      last = hidden
    }
    if (last !== null) put(1, last)
  }
  // What lies under a line that is seen needs no dashes.
  const seen = [...drawn.visible.values()]
  const seenTree = new Tree(seen.map(({ a, b }) => boxAround([a, b])))
  const covered = (p: Vec): boolean => {
    let found = false
    seenTree.near({ low: p, high: p }, (index) => {
      const { a, b } = nth(seen, index)
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      found ||= Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / length < SAME * 2
    })
    return found
  }
  const hidden = [...drawn.hidden.values()].filter(({ a, b }) => ![0.25, 0.5, 0.75].every((k) => covered(mix(a, b, k))))

  const paper = boxAround(scenes.flatMap(({ solid }) => solid.points.map(flat)))
  return {
    visible: joined(seen),
    hidden: joined(hidden),
    circles: scenes.flatMap(({ circles }) =>
      circles.filter(({ axis }) => Math.abs(dot(axis, out)) > 1 - 1e-9).map(({ center, radius }) => ({ at: onPaper(look, center), radius }))
    ),
    min: [paper.low.x, paper.low.y],
    max: [paper.high.x, paper.high.y]
  }
}

/** Pieces of one edge that follow each other become one line. */
function joined(pieces: readonly { line: number; a: Vec; b: Vec }[]): Point[][] {
  const lines: Point[][] = []
  for (const [index, { line, a, b }] of pieces.entries()) {
    const open = lines.at(-1)
    const last = pieces[index - 1]
    if (open && last?.line === line && Math.hypot(last.b.x - a.x, last.b.y - a.y) < 1e-9) open.push([round(b.x), round(b.y)])
    else lines.push([[round(a.x), round(a.y)], [round(b.x), round(b.y)]])
  }
  return lines
}
