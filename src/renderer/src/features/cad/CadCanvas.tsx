import { useEffect, useMemo, useRef, useState } from 'react'
import { explodeParts, scaleShifts } from '@/lib/cad/place'
import { currentOf, useCad } from '@/stores/cad'
import { createViewer, LOOKS, type Look, type Viewer } from './viewer'

/** The exact model. Faces and edges can be picked, and a second one with Shift. */
export function CadCanvas(): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [viewer, setViewer] = useState<Viewer | null>(null)
  const { bodies, picks, measured, spread } = useCad()
  const parts = useCad((state) => currentOf(state)?.parts)
  const colors = parts?.map(({ id, color }) => `${id} ${color}`).join()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const made = createViewer(canvas, (picked, more) => useCad.getState().pick(picked, more))
    setViewer(made)
    return () => made.dispose()
  }, [])

  const colorOf = (id: string): string => currentOf(useCad.getState())?.parts.find((part) => part.id === id)?.color ?? 'white'
  useEffect(() => viewer?.show(bodies, colorOf), [viewer, bodies])
  useEffect(() => viewer?.recolor(colorOf), [viewer, colors])
  const apart = useMemo(() => explodeParts(bodies), [bodies])
  useEffect(() => viewer?.shift(scaleShifts(apart, spread)), [viewer, apart, spread])
  // Measured where the parts belong, so the line has no place while they are apart.
  useEffect(() => viewer?.mark(picks, measured && spread === 0 ? measured : null), [viewer, bodies, picks, measured, spread])

  return (
    <>
      <canvas ref={canvasRef} role="img" aria-label="The design in 3D. Drag to turn it, click faces and edges to measure them." className="absolute inset-0 size-full" />
      <div role="group" aria-label="Look from" className="glass absolute bottom-3 left-3 flex p-1">
        {(Object.keys(LOOKS) as Look[]).map((look) => (
          <button
            key={look}
            type="button"
            onClick={() => viewer?.look(look)}
            className="rounded-lg px-2 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink"
          >
            {LOOKS[look].label}
          </button>
        ))}
        <button type="button" onClick={() => viewer?.frame()} className="rounded-lg px-2 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink">
          Fit
        </button>
      </div>
    </>
  )
}
