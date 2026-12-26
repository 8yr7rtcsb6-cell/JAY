import { useMemo, useRef, useState } from 'react'
import type { CadDesign } from '@shared/cad'
import { Button } from '@/components/Button'
import { Slider } from '@/components/Slider'
import { mm } from '@/lib/cad/features'
import { cutLine, layOut, pathOf, scaleName, type Angle, type Paper, type PlacedView } from '@/lib/cad/sheet'
import { download } from '@/lib/download'
import { useCad } from '@/stores/cad'

/** Line widths and text heights on paper, in millimetres. The sheet is a file of its own, so it can't use the app's colours. */
const INK = { fill: 'none', stroke: 'black', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const TEXT = { fill: 'black', stroke: 'none', fontFamily: 'sans-serif', fontSize: 3.2 } as const

function Arrow({ x, y, angle }: { x: number; y: number; angle: number }): React.JSX.Element {
  return <path d="M0 0L-2.4 0.6L-2.4 -0.6Z" fill="black" stroke="none" transform={`translate(${x} ${y}) rotate(${angle})`} />
}

/** A size along the bottom or the left side of a view, `away` millimetres from it. */
function Dimension({ view, side, away }: { view: PlacedView; side: 'below' | 'left'; away: number }): React.JSX.Element {
  const { left, top, width, height } = view
  const [min, max] = [view.view.min, view.view.max]
  if (side === 'below') {
    const y = top + height + away
    return (
      <g strokeWidth={0.18}>
        <path {...INK} d={`M${left} ${top + height + 1.5}V${y + 1.5}M${left + width} ${top + height + 1.5}V${y + 1.5}M${left} ${y}H${left + width}`} />
        <Arrow x={left} y={y} angle={180} />
        <Arrow x={left + width} y={y} angle={0} />
        <text {...TEXT} x={left + width / 2} y={y - 1} textAnchor="middle">
          {mm(max[0] - min[0])}
        </text>
      </g>
    )
  }
  const x = left - away
  return (
    <g strokeWidth={0.18}>
      <path {...INK} d={`M${left - 1.5} ${top}H${x - 1.5}M${left - 1.5} ${top + height}H${x - 1.5}M${x} ${top}V${top + height}`} />
      <Arrow x={x} y={top} angle={-90} />
      <Arrow x={x} y={top + height} angle={90} />
      <text {...TEXT} textAnchor="middle" transform={`translate(${x - 1} ${top + height / 2}) rotate(-90)`}>
        {mm(max[1] - min[1])}
      </text>
    </g>
  )
}

function HoleSizes({ view, scale }: { view: PlacedView; scale: number }): React.JSX.Element {
  return (
    <g strokeWidth={0.18}>
      {view.circles.slice(0, 5).map(({ radius, count, at }, index) => {
        const [x, y] = view.at(at)
        const [tx, ty] = [view.left + view.width + 5, view.top - 1 - (Math.min(5, view.circles.length) - 1 - index) * 4.2]
        const angle = Math.atan2(ty - y, tx - x)
        const edge = [x + Math.cos(angle) * radius * scale, y + Math.sin(angle) * radius * scale] as const
        return (
          <g key={radius}>
            <path {...INK} d={`M${tx + 1.5} ${ty}H${tx}L${edge[0]} ${edge[1]}`} />
            <Arrow x={edge[0]} y={edge[1]} angle={(angle * 180) / Math.PI + 180} />
            <text {...TEXT} fontSize={2.8} x={tx + 2} y={ty + 1}>
              {count > 1 && `${count}× `}Ø{mm(radius * 2)}
            </text>
          </g>
        )
      })}
    </g>
  )
}

function View({ view, scale, cut }: { view: PlacedView; scale: number; cut: boolean }): React.JSX.Element {
  const { visible, hidden, hatched } = view.view
  // Leaves room for the ends of the section line.
  const away = cut ? 14 : 8
  return (
    <g>
      {hatched.map(({ part, loops }, index) => (
        <path key={`${part} ${index}`} d={pathOf(view, loops, true)} fill={`url(#hatch-${index % 2})`} fillRule="evenodd" stroke="none" />
      ))}
      <path {...INK} strokeWidth={0.18} strokeDasharray="1.6 0.9" d={pathOf(view, hidden)} />
      <path {...INK} strokeWidth={0.4} d={pathOf(view, visible)} />
      {view.name !== 'iso' && (
        <g {...INK} strokeWidth={0.13} strokeDasharray="4 0.8 0.8 0.8">
          {view.circles.length > 0 &&
            view.view.circles.map(({ at, radius }, index) => {
              const [x, y] = view.at(at)
              const reach = radius * scale + 1.5
              return <path key={index} d={`M${x - reach} ${y}H${x + reach}M${x} ${y - reach}V${y + reach}`} />
            })}
        </g>
      )}
      {(view.name === 'front' || view.name === 'section') && <Dimension view={view} side="below" away={away} />}
      {(view.name === 'front' || view.name === 'top') && <Dimension view={view} side="left" away={away} />}
      <HoleSizes view={view} scale={scale} />
      {view.name === 'section' && (
        <text {...TEXT} fontSize={4} x={view.left + view.width / 2} y={view.top - 4} textAnchor="middle">
          A–A
        </text>
      )}
    </g>
  )
}

/** Orthographic views from FreeCAD on a sheet that prints to scale. */
export function DrawingView({ design, controls }: { design: CadDesign; controls: React.ReactNode }): React.JSX.Element {
  const { views, building, drawingCut, setDrawingCut, cut, spread, setSpread, bodies } = useCad()
  const sheetRef = useRef<SVGSVGElement>(null)
  const [paper, setPaper] = useState<Paper>('A4')
  const [angle, setAngle] = useState<Angle>('third')
  const sheet = useMemo(() => (views ? layOut(views, paper, angle) : null), [views, paper, angle])
  const line = sheet && drawingCut ? cutLine(sheet.placed, cut) : null
  // The arrows point the way one looks at the section.
  const arrow = cut.axis === 'x' ? (cut.flip ? 0 : 180) : cut.axis === 'y' ? (cut.flip ? -90 : 90) : cut.flip ? -90 : 90

  const save = (): void => {
    const svg = sheetRef.current
    if (!svg) return
    const copy = svg.cloneNode(true) as SVGSVGElement
    copy.removeAttribute('class')
    copy.setAttribute('width', `${sheet?.width ?? 0}mm`)
    copy.setAttribute('height', `${sheet?.height ?? 0}mm`)
    download(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }), `${design.name}.svg`)
  }
  const { title } = sheet ?? {}
  const cells = title ? ([0, 0.42, 0.56, 0.8] as const).map((part) => title.left + title.width * part) : []

  return (
    <div className="absolute inset-0 flex flex-col gap-3 px-3 pt-17 pb-14">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select aria-label="Paper" value={paper} onChange={(event) => setPaper(event.target.value as Paper)} className="field w-auto! py-1!">
          <option>A4</option>
          <option>A3</option>
        </select>
        <select aria-label="Arrangement" value={angle} onChange={(event) => setAngle(event.target.value as Angle)} className="field w-auto! py-1!">
          <option value="third">Third angle</option>
          <option value="first">First angle</option>
        </select>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={drawingCut} onChange={(event) => setDrawingCut(event.target.checked)} className="accent-cyan" />
          Section
        </label>
        <Button className="py-1! text-sm" disabled={!sheet || building} onClick={save}>
          Save SVG
        </Button>
      </div>
      <div className="flex flex-wrap items-start gap-2 empty:hidden">
        {controls}
        {bodies.length > 1 && (
          <div className="glass w-60 p-3 text-sm">
            <Slider label="Exploded view" value={spread} step={0.02} show={(value) => `${Math.round(value * 100)}%`} onChange={setSpread} />
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {sheet && title ? (
          <svg
            ref={sheetRef}
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`0 0 ${sheet.width} ${sheet.height}`}
            role="img"
            aria-label={`Drawing of ${design.name}`}
            className={`size-full transition-opacity ${building ? 'opacity-50' : ''}`}
          >
            <defs>
              {[45, -45].map((turn, index) => (
                <pattern key={turn} id={`hatch-${index}`} width={2.2} height={2.2} patternUnits="userSpaceOnUse" patternTransform={`rotate(${turn})`}>
                  <path d="M0 0V2.2" stroke="black" strokeWidth={0.25} />
                </pattern>
              ))}
            </defs>
            <rect width={sheet.width} height={sheet.height} fill="white" />
            <rect {...INK} x={10} y={10} width={sheet.width - 20} height={sheet.height - 20} strokeWidth={0.5} />
            {sheet.placed.map((view) => (
              <View key={view.name} view={view} scale={sheet.scale} cut={line?.view === view} />
            ))}
            {line && (
              <g>
                <path {...INK} strokeWidth={0.3} strokeDasharray="5 1 1 1" d={`M${line.from.join(' ')}L${line.to.join(' ')}`} />
                {[line.from, line.to].map(([x, y], index) => (
                  <g key={index}>
                    <Arrow x={x + 3 * Math.cos((arrow * Math.PI) / 180)} y={y + 3 * Math.sin((arrow * Math.PI) / 180)} angle={arrow} />
                    <path {...INK} strokeWidth={0.3} d={`M${x} ${y}l${3 * Math.cos((arrow * Math.PI) / 180)} ${3 * Math.sin((arrow * Math.PI) / 180)}`} />
                    <text {...TEXT} fontSize={4} x={x - (cut.axis === 'x' ? 0 : index === 0 ? 3 : -3)} y={y + (cut.axis === 'x' ? (index === 0 ? -1.5 : 4.5) : 1.4)} textAnchor="middle">
                      A
                    </text>
                  </g>
                ))}
              </g>
            )}
            <rect {...INK} x={title.left} y={title.top} width={title.width} height={title.height} strokeWidth={0.5} />
            <path {...INK} strokeWidth={0.25} d={cells.slice(1).map((x) => `M${x} ${title.top}V${title.top + title.height}`).join('')} />
            {[
              ['Title', design.name.length > 44 ? `${design.name.slice(0, 43)}…` : design.name],
              ['Scale', scaleName(sheet.scale)],
              ['Views', `${angle === 'third' ? 'Third' : 'First'} angle${spread > 0 ? ', exploded' : ''}`],
              ['Dimensions in mm', `${paper}, ${new Date(design.updatedAt).toISOString().slice(0, 10)}`]
            ].map(([label, value], index) => (
              <g key={label}>
                <text {...TEXT} fontSize={2.3} x={(cells[index] ?? 0) + 2} y={title.top + 4.5}>
                  {label}
                </text>
                <text {...TEXT} fontSize={index === 0 ? 5 : 3.8} x={(cells[index] ?? 0) + 2} y={title.top + 12.5}>
                  {value}
                </text>
              </g>
            ))}
          </svg>
        ) : (
          <p className="grid h-full place-items-center text-mute">{building ? 'Drawing the views' : 'There is nothing to draw yet.'}</p>
        )}
      </div>
    </div>
  )
}
