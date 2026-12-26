import { useEffect, useRef, useState } from 'react'
import type { Machine, ToolPath } from '@shared/forge'
import type { PathPlace } from '@/lib/toolPath'
import { createPathViewer, type PathViewer } from './pathViewer'

interface Props {
  machine: Machine
  path: ToolPath | null
  place: PathPlace
  className?: string
}

/** The path of the tool in the machine's own space. */
export function PathCanvas({ machine, path, place, className = '' }: Props): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [viewer, setViewer] = useState<PathViewer | null>(null)
  const [moves, setMoves] = useState(false)
  const { kind, size } = machine
  const shape = size.join()

  useEffect(() => {
    if (!canvasRef.current) return
    const made = createPathViewer(canvasRef.current)
    setViewer(made)
    return () => made.dispose()
  }, [])
  useEffect(() => viewer?.show(path, { kind, size }), [viewer, path, kind, shape])
  useEffect(() => viewer?.at(place), [viewer, path, place])
  useEffect(() => viewer?.moves(moves), [viewer, moves])

  const small = 'rounded-lg px-2 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink aria-pressed:text-cyan'
  return (
    <div className={`relative overflow-hidden rounded-xl border border-line bg-hull ${className}`}>
      <canvas ref={canvasRef} role="img" aria-label="The path of the tool in 3D. Drag to turn it, scroll to zoom." className="absolute inset-0 size-full" />
      <div role="group" aria-label="View" className="glass absolute bottom-3 left-3 flex p-1">
        <button type="button" disabled={!path} onClick={() => viewer?.look('part')} className={small}>
          Part
        </button>
        <button type="button" onClick={() => viewer?.look('machine')} className={small}>
          Machine
        </button>
        <button type="button" disabled={!path} aria-pressed={moves} onClick={() => setMoves(!moves)} className={small}>
          Moves
        </button>
      </div>
    </div>
  )
}
