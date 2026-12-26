import type { Finding, Machine, RecipeOf } from '@shared/forge'
import { ForgeError } from './gcode'
import { areaOf, overlaps, sectionAt, type Point, type Solid } from './mesh'

export interface Written {
  gcode: string
  findings: Finding[]
}

const fixed = (value: number): string => {
  const text = value.toFixed(3).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}

/** Names come from people and files. In a comment they must not be able to end the line. */
const header = (what: string, lines: string[]): string[] => [
  `; ${what}, made by JAY`,
  ...lines.map((line) => `; ${line.replace(/[^\x20-\x7e]+/g, ' ')}`)
]

/* ---------- Laser: one outline ---------- */

const inside = ([x, y]: Point, loop: Point[]): boolean => {
  let within = false
  for (const [index, [ax, ay]] of loop.entries()) {
    const [bx, by] = loop[(index + 1) % loop.length] ?? [ax, ay]
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) within = !within
  }
  return within
}

export function writeLaser(solid: Solid, recipe: RecipeOf<'laser'>, { fullPower, size }: Machine): Written {
  const { loops, open } = sectionAt(solid, solid.size[2] * recipe.at)
  if (loops.length === 0) throw new ForgeError('There is no closed outline at this height. Pick another height, or repair the model.')
  // Holes before the outline around them, because the part may move once it is loose.
  const depth = loops.map((loop) => loops.filter((other) => other !== loop && loop[0] && inside(loop[0], other)).length)
  const order = loops.map((loop, index) => ({ loop, depth: depth[index] ?? 0 })).sort((a, b) => b.depth - a.depth || Math.abs(areaOf(a.loop)) - Math.abs(areaOf(b.loop)))
  const power = Math.max(1, Math.round((recipe.power / 100) * fullPower))
  const [ox, oy] = [Math.max(0, (size[0] - solid.size[0]) / 2), Math.max(0, (size[1] - solid.size[1]) / 2)]
  const lines = [
    ...header('Laser cutting', [`${recipe.material} ${recipe.thickness} mm, ${recipe.power}% power, ${recipe.speed} mm/min, ${recipe.passes} passes`]),
    'G21', 'G90', 'G17', 'M5', `F${fixed(recipe.speed)}`, 'M3 S0'
  ]
  for (const { loop } of order) {
    const at = ([x, y]: Point): string => `X${fixed(x + ox)} Y${fixed(y + oy)}`
    const [first] = loop
    if (!first) continue
    lines.push(`G0 ${at(first)} S0`)
    for (let pass = 0; pass < recipe.passes; pass++) {
      for (const point of [...loop.slice(1), first]) lines.push(`G1 ${at(point)} S${power}`)
    }
    lines.push('G1 S0')
  }
  lines.push('M5', 'G0 X0 Y0', '')
  const findings: Finding[] = [
    { level: 'look', text: 'The beam follows the outline itself. JAY doesn’t make up for the width of the cut, so parts come out slightly smaller.' }
  ]
  if (open > 0) findings.push({ level: 'look', text: 'The model has gaps at this height, so some lines are missing. Look at the preview.' })
  if (overlaps(loops)) findings.push({ level: 'look', text: 'Bodies overlap, so the laser would cut through where they meet. Join them first.' })
  return { gcode: lines.join('\n'), findings }
}

/* ---------- Mill: everything the tool reaches from above ---------- */

const MOST_CELLS = 3_000_000

/** How high the model is over each spot of a fine grid, seen from above. */
function heights({ corners }: Solid, cell: number, columns: number, rows: number, margin: number): Float32Array {
  const map = new Float32Array(columns * rows)
  const stamp = (x: number, y: number, z: number): void => {
    const [column, row] = [Math.round((x + margin) / cell), Math.round((y + margin) / cell)]
    if (column < 0 || row < 0 || column >= columns || row >= rows) return
    const at = row * columns + column
    if (z > (map[at] ?? 0)) map[at] = z
  }
  for (let at = 0; at < corners.length; at += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners.subarray(at, at + 9) as unknown as [number, number, number, number, number, number, number, number, number]
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(area) > 1e-9) {
      const [left, right] = [Math.min(ax, bx, cx), Math.max(ax, bx, cx)]
      const [low, high] = [Math.min(ay, by, cy), Math.max(ay, by, cy)]
      for (let row = Math.ceil((low + margin) / cell); row <= Math.floor((high + margin) / cell); row++) {
        const y = row * cell - margin
        for (let column = Math.ceil((left + margin) / cell); column <= Math.floor((right + margin) / cell); column++) {
          const x = column * cell - margin
          const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area
          const v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area
          if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) stamp(x, y, az + u * (bz - az) + v * (cz - az))
        }
      }
    }
    // Along the edges as well, or a thin upright wall would fall between the grid’s spots.
    for (const [px, py, pz, qx, qy, qz] of [[ax, ay, az, bx, by, bz], [bx, by, bz, cx, cy, cz], [cx, cy, cz, ax, ay, az]] as const) {
      const steps = Math.max(1, Math.ceil(Math.hypot(qx - px, qy - py) / (cell * 0.7)))
      for (let step = 0; step <= steps; step++) stamp(px + ((qx - px) * step) / steps, py + ((qy - py) * step) / steps, pz + ((qz - pz) * step) / steps)
    }
  }
  return map
}

export function writeMill(solid: Solid, recipe: RecipeOf<'mill'>): Written {
  const { tool, tip, down, over, feed, plunge, spindle, leave } = recipe
  const radius = tool / 2
  const [width, depth, height] = solid.size
  if (leave >= height) throw new ForgeError('This leaves the whole height standing. Make the floor thinner.')
  const margin = tool + 1
  const cell = Math.max(tool / 12, Math.sqrt(((width + 2 * margin) * (depth + 2 * margin)) / MOST_CELLS))
  if (cell > tool / 3) throw new ForgeError('This tool is too small for a model of this size. Use a larger one.')
  const [columns, rows] = [Math.ceil((width + 2 * margin) / cell) + 1, Math.ceil((depth + 2 * margin) / cell) + 1]
  const model = heights(solid, cell, columns, rows, margin)

  // How low the tip may go at each spot without any part of the tool touching the model.
  const reach = Math.ceil(radius / cell) + 1
  const offsets: [number, number, number][] = []
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      // The model may be higher anywhere within the spot, so its nearest corner counts.
      const far = Math.max(0, Math.hypot(dx, dy) * cell - cell * 0.71)
      if (far < radius) offsets.push([dx, dy, tip === 'ball' ? radius - Math.sqrt(radius ** 2 - far ** 2) : 0])
    }
  }
  const lowest = new Float32Array(columns * rows).fill(leave)
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const top = model[row * columns + column] ?? 0
      if (top <= leave) continue
      for (const [dx, dy, rise] of offsets) {
        const [c, r] = [column + dx, row + dy]
        if (c < 0 || r < 0 || c >= columns || r >= rows) continue
        const at = r * columns + c
        if (top - rise > (lowest[at] ?? 0)) lowest[at] = top - rise
      }
    }
  }

  /** Whether the tool can go straight across at this height without touching the model. */
  const clear = ([ax, ay]: Point, [bx, by]: Point, height: number): boolean => {
    const steps = Math.ceil((Math.hypot(bx - ax, by - ay) / cell) * 2) + 1
    return Array.from({ length: steps + 1 }, (_, step) => step / steps).every((part) => {
      const [x, y] = [(ax + (bx - ax) * part) / cell, (ay + (by - ay) * part) / cell]
      return [Math.floor(y), Math.ceil(y)].every((row) => [Math.floor(x), Math.ceil(x)].every((column) => (lowest[row * columns + column] ?? Infinity) <= height + 1e-6))
    })
  }

  const safe = 5
  const lines = [
    ...header('Milling', [
      `${recipe.material}, ${tool} mm ${tip} end mill, ${spindle} rpm`,
      `Material: ${fixed(width + 2 * margin)} x ${fixed(depth + 2 * margin)} x ${fixed(height)} mm`,
      'Zero is the front left corner of the material, at its top'
    ]),
    'G21', 'G90', 'G17', `G0 Z${safe}`, `M3 S${spindle}`, 'G4 P3'
  ]
  // The machine counts down from the top of the material.
  const Z = (z: number): string => `Z${fixed(z - height)}`
  const stride = Math.max(1, Math.round((tool * over) / cell))
  const start = Math.round(radius / cell)
  const [lastColumn, lastRow] = [columns - 1 - start, rows - 1 - start]
  let here: Point | null = null
  let level = height
  let forward = true
  while (level > leave + 1e-6) {
    const above = level
    level = Math.max(leave, level - down)
    const tipAt = (at: number): number => Math.max(level, lowest[at] ?? 0)
    for (let row = start; row <= lastRow; row = row < lastRow ? Math.min(lastRow, row + stride) : row + 1) {
      const list = Array.from({ length: lastColumn - start + 1 }, (_, index) => row * columns + (forward ? start + index : lastColumn - index))
      let run: number[] = []
      const cut = (): void => {
        const [first] = run
        const spot = (at: number): string => `X${fixed((at % columns) * cell)} Y${fixed(Math.floor(at / columns) * cell)}`
        if (first !== undefined && run.length > 1) {
          const [x, y] = [(first % columns) * cell, Math.floor(first / columns) * cell]
          const near = here !== null && Math.hypot(here[0] - x, here[1] - y) < stride * cell * 1.5 && clear(here, [x, y], above)
          if (near) {
            // Up to the last level, where everything is gone already, then over to the next row.
            lines.push(`G1 ${Z(above)} F${fixed(feed)}`, `G1 ${spot(first)}`)
          } else {
            lines.push(`G0 Z${safe}`, `G0 ${spot(first)}`)
          }
          lines.push(`G1 ${Z(tipAt(first))} F${fixed(plunge)}`)
          let speed = ` F${fixed(feed)}`
          // One line for as many spots as stay within a hair of it, measured from where it starts.
          let from = 0
          let [flattest, steepest] = [-Infinity, Infinity]
          for (let index = 1; index < run.length; index++) {
            const [base, at, after] = [run[from], run[index], run[index + 1]]
            if (at === undefined || base === undefined) continue
            const slope = (spotAt: number, count: number, slack: number): number => (tipAt(spotAt) - tipAt(base) + slack) / count
            flattest = Math.max(flattest, slope(at, index - from, -0.004))
            steepest = Math.min(steepest, slope(at, index - from, 0.004))
            const next = after === undefined ? NaN : slope(after, index + 1 - from, 0)
            if (next >= flattest && next <= steepest) continue
            lines.push(`G1 ${spot(at)} ${Z(tipAt(at))}${speed}`)
            speed = ''
            from = index
            ;[flattest, steepest] = [-Infinity, Infinity]
          }
          const last = run.at(-1) ?? first
          here = [(last % columns) * cell, Math.floor(last / columns) * cell]
        }
        run = []
      }
      for (const at of list) {
        if ((lowest[at] ?? 0) < above - 1e-4) run.push(at)
        else cut()
      }
      cut()
      forward = !forward
    }
    here = null
  }
  lines.push(`G0 Z${safe}`, 'M5', 'G0 X0 Y0', '')
  if (lines.length < 14) throw new ForgeError('This tool can’t reach anything to cut. Use a smaller one.')
  const findings: Finding[] = [
    { level: 'look', text: `The material has to be ${fixed(width + 2 * margin)} × ${fixed(depth + 2 * margin)} × ${fixed(height)} mm. Zero is its front left corner, at the top.` },
    { level: 'look', text: 'The tool goes straight down into the material, so it has to be able to cut with its middle. Clamps must be outside the material.' },
    { level: 'look', text: 'It cuts only from above. What is hidden under an overhang stays, and inner corners keep the radius of the tool.' }
  ]
  if (leave === 0) findings.push({ level: 'look', text: 'Nothing stays at the bottom, so the part comes loose and the tool reaches the bed.' })
  return { gcode: lines.join('\n'), findings }
}

/* ---------- Printer: simple layers for the simulator ---------- */

const HEAT = { PLA: [210, 60], PETG: [240, 80], ABS: [250, 100], TPU: [225, 50] } as const

export function writeLayers(solid: Solid, recipe: RecipeOf<'layers'>, { size }: Machine): Written {
  const line = 0.45
  const { layer } = recipe
  const count = Math.max(1, Math.round(solid.size[2] / layer))
  const [ox, oy] = [(size[0] - solid.size[0]) / 2, (size[1] - solid.size[1]) / 2]
  const [nozzle, bed] = HEAT[recipe.material]
  const push = (length: number): string => (length * line * layer / (Math.PI * 0.875 ** 2)).toFixed(5)
  const lines = [
    ...header('Simulated printing. Not for a real printer', [`${recipe.material}, ${layer} mm layers, ${recipe.infill}% infill`]),
    'G21', 'G90', 'M83', `M140 S${bed}`, `M104 S${nozzle}`, 'G28', `M190 S${bed}`, `M109 S${nozzle}`
  ]
  let open = 0
  let moves = 0
  for (let index = 0; index < count; index++) {
    const section = sectionAt(solid, Math.min(solid.size[2] - 1e-3, (index + 0.5) * layer))
    open += section.open
    const z = (index + 1) * layer
    lines.push(`;LAYER_CHANGE`, `G1 Z${fixed(z)} F600`)
    const draw = (points: Point[], feed: number): void => {
      const [first, ...rest] = points
      if (!first) return
      lines.push(`G1 X${fixed(first[0] + ox)} Y${fixed(first[1] + oy)} F9000`)
      let from = first
      for (const [step, to] of rest.entries()) {
        const far = Math.hypot(to[0] - from[0], to[1] - from[1])
        lines.push(`G1 X${fixed(to[0] + ox)} Y${fixed(to[1] + oy)} E${push(far)}${step === 0 ? ` F${feed}` : ''}`)
        from = to
      }
      moves += rest.length
    }
    for (const loop of section.loops) if (loop[0]) draw([...loop, loop[0]], index === 0 ? 1500 : 3000)
    const dense = index < 3 || index >= count - 3
    if (dense || recipe.infill > 0) for (const pair of hatch(section.loops, dense ? line : line / (recipe.infill / 100), index % 2 === 0)) draw(pair, index === 0 ? 1800 : 4800)
    if (moves > 1_500_000) throw new ForgeError('This model needs too many lines for the simulator. Use thicker layers or less infill.')
  }
  lines.push('M104 S0', 'M140 S0', `G1 Z${fixed(Math.min(size[2], count * layer + 10))} F600`, 'M84', '')
  return { gcode: lines.join('\n'), findings: open > 0 ? [{ level: 'look', text: 'The model has gaps, so some layers aren’t complete.' }] : [] }
}

/** Parallel lines inside the outlines. `flat` runs them along X, otherwise along Y. */
function hatch(loops: Point[][], gap: number, flat: boolean): [Point, Point][] {
  const edges = loops.flatMap((loop) =>
    loop.map(([x, y], index) => {
      const [nx, ny] = loop[(index + 1) % loop.length] ?? [x, y]
      return flat ? [y, x, ny, nx] as const : [x, y, nx, ny] as const
    })
  )
  const lines = new Map<number, { at: number; turn: number }[]>()
  for (const [a, b, c, d] of edges) {
    const [low, high] = [Math.min(a, c), Math.max(a, c)]
    for (let row = Math.ceil(low / gap - 0.5); (row + 0.5) * gap < high; row++) {
      const level = (row + 0.5) * gap
      if (level < low) continue
      const list = lines.get(row) ?? []
      list.push({ at: b + ((level - a) / (c - a)) * (d - b), turn: c > a ? 1 : -1 })
      lines.set(row, list)
    }
  }
  const result: [Point, Point][] = []
  for (const row of [...lines.keys()].sort((a, b) => a - b)) {
    const crossings = (lines.get(row) ?? []).sort((a, b) => a.at - b.at)
    let turns = 0
    const level = (row + 0.5) * gap
    for (const [index, { at, turn }] of crossings.entries()) {
      turns += turn
      const next = crossings[index + 1]
      if (turns === 0 || !next || next.at - at < 0.2) continue
      const pair: [Point, Point] = flat ? [[at, level], [next.at, level]] : [[level, at], [level, next.at]]
      result.push(result.length % 2 === 0 ? pair : [pair[1], pair[0]])
    }
  }
  return result
}

/* ---------- Arm: take it here, put it there ---------- */

export function writeCarry(solid: Solid, { fromX, fromY, toX, toY, lift, speed }: RecipeOf<'carry'>): Written {
  const grip = solid.size[2] / 2
  const high = solid.size[2] + lift
  const [fast, slow] = [fixed(speed * 60), fixed(Math.min(speed, 50) * 60)]
  const lines = [
    ...header('Simulated arm. Not for a real robot', ['Zero is the middle of the arm’s base']),
    'G21', 'G90',
    `G1 X${fixed(fromX)} Y${fixed(fromY)} Z${fixed(high)} F${fast}`,
    `G1 Z${fixed(grip)} F${slow}`, 'M10', 'G4 P1',
    `G1 Z${fixed(high)} F${slow}`,
    `G1 X${fixed(toX)} Y${fixed(toY)} F${fast}`,
    `G1 Z${fixed(grip)} F${slow}`, 'G4 P1', 'M11',
    `G1 Z${fixed(high)} F${slow}`, ''
  ]
  return {
    gcode: lines.join('\n'),
    findings: [
      { level: 'look', text: 'It goes in straight lines, without looking at the arm’s joints or anything in its way.' },
      ...(Math.hypot(fromX, fromY) < 150 || Math.hypot(toX, toY) < 150 ? [{ level: 'look' as const, text: 'A place is very close to the base, which most arms can’t reach.' }] : [])
    ]
  }
}
