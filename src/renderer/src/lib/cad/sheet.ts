import type { Cut, DrawnView, Point, ViewName } from '@shared/cad'

/** Lays out a technical drawing. All results are millimetres on paper, with Y down as SVG has it. */

export const PAPERS = { A4: [297, 210], A3: [420, 297] } as const
export type Paper = keyof typeof PAPERS
/** Where the other views go. Third angle is usual in North America, first angle in Europe and Asia. */
export type Angle = 'first' | 'third'

const SCALES = [20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000]
const MARGIN = 10
/** Room between views for dimensions and hole sizes. */
const GAP = [26, 18] as const
const TITLE_HEIGHT = 18

const CELLS: Record<Angle, Record<ViewName, readonly [column: number, row: number]>> = {
  third: { top: [0, 0], iso: [1, 0], front: [0, 1], right: [1, 1], section: [2, 1] },
  first: { right: [0, 0], front: [1, 0], iso: [2, 0], top: [1, 1], section: [2, 1] }
}

export interface PlacedView {
  name: ViewName
  /** The paper's coordinates of a point in the view. */
  at: (point: Point) => Point
  left: number
  top: number
  width: number
  height: number
  view: DrawnView
  /** Sizes of circles seen from the front, once per size. */
  circles: { radius: number; count: number; at: Point }[]
}

export interface Sheet {
  width: number
  height: number
  scale: number
  title: { left: number; top: number; width: number; height: number }
  placed: PlacedView[]
}

function circlesOf({ circles }: DrawnView): PlacedView['circles'] {
  const places = new Map<string, { radius: number; at: Point }>()
  // A hole has a circle at both ends.
  for (const { at, radius } of circles) places.set([...at, radius].map((value) => value.toFixed(2)).join(), { at, radius })
  const sizes = new Map<string, PlacedView['circles'][number]>()
  for (const { at, radius } of places.values()) {
    const size = radius.toFixed(3)
    const known = sizes.get(size)
    if (known) {
      known.count++
      // The sizes are written at the top right, so the nearest one gets the arrow.
      if (at[0] + at[1] > known.at[0] + known.at[1]) known.at = at
    }
    else sizes.set(size, { radius, at, count: 1 })
  }
  return [...sizes.values()].toSorted((a, b) => b.radius - a.radius)
}

export function layOut(views: DrawnView[], paper: Paper, angle: Angle): Sheet {
  const [width, height] = PAPERS[paper]
  const cells = CELLS[angle]
  const columns = [0, 0, 0]
  const rows = [0, 0]
  for (const { name, min, max } of views) {
    const [column, row] = cells[name]
    columns[column] = Math.max(columns[column] ?? 0, max[0] - min[0])
    rows[row] = Math.max(rows[row] ?? 0, max[1] - min[1])
  }
  const used = columns.filter((size) => size > 0).length
  const free = [width - 2 * MARGIN - (used + 1) * GAP[0], height - 2 * MARGIN - TITLE_HEIGHT - 3 * GAP[1]] as const
  const needed = [columns.reduce((a, b) => a + b, 0), rows.reduce((a, b) => a + b, 0)] as const
  const scale = SCALES.find((entry) => needed[0] * entry <= free[0] && needed[1] * entry <= free[1]) ?? 1 / 1000

  // What is left over goes between and around the views.
  const spare = [(free[0] - needed[0] * scale) / (used + 1), (free[1] - needed[1] * scale) / 3] as const
  const start = (sizes: number[], index: number, side: 0 | 1): number =>
    MARGIN + sizes.slice(0, index).reduce((sum, size) => sum + (size > 0 ? size * scale + GAP[side] + spare[side] : 0), GAP[side] + spare[side])

  const placed = views.map((view): PlacedView => {
    const { name, min, max } = view
    const [column, row] = cells[name]
    const size = [(max[0] - min[0]) * scale, (max[1] - min[1]) * scale] as const
    const left = start(columns, column, 0) + ((columns[column] ?? 0) * scale - size[0]) / 2
    const top = start(rows, row, 1) + ((rows[row] ?? 0) * scale - size[1]) / 2
    return {
      name,
      view,
      left,
      top,
      width: size[0],
      height: size[1],
      at: ([x, y]) => [left + (x - min[0]) * scale, top + (max[1] - y) * scale],
      circles: name === 'iso' || name === 'section' ? [] : circlesOf(view)
    }
  })
  return { width, height, scale, placed, title: { left: MARGIN, top: height - MARGIN - TITLE_HEIGHT, width: width - 2 * MARGIN, height: TITLE_HEIGHT } }
}

export const scaleName = (scale: number): string => (scale >= 1 ? `${scale} : 1` : `1 : ${Math.round(1 / scale)}`)

const digits = (value: number): string => value.toFixed(2).replace(/\.?0+$/, '')
export const pathOf = (view: PlacedView, lines: Point[][], close = false): string =>
  lines.map((line) => `M${line.map((point) => view.at(point).map(digits).join(' ')).join('L')}${close ? 'Z' : ''}`).join('')

/** The view a section line is drawn in, and the line itself. */
export function cutLine(placed: PlacedView[], cut: Cut): { from: Point; to: Point; view: PlacedView } | null {
  const view = placed.find(({ name }) => name === (cut.axis === 'y' ? 'top' : 'front'))
  if (!view) return null
  const { min, max } = view.view
  const [from, to]: [Point, Point] = cut.axis === 'x' ? [[cut.at, max[1]], [cut.at, min[1]]] : [[min[0], cut.at], [max[0], cut.at]]
  const beyond = 6
  const [a, b] = [view.at(from), view.at(to)]
  return cut.axis === 'x'
    ? { view, from: [a[0], a[1] - beyond], to: [b[0], b[1] + beyond] }
    : { view, from: [a[0] - beyond, a[1]], to: [b[0] + beyond, b[1]] }
}
