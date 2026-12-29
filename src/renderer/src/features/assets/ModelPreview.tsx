import { useEffect, useRef } from 'react'
import { NeutralToneMapping, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Asset } from '@shared/assets'
import { pixelRatio, quality } from '@/lib/look'
import { assemble, lights, lookAt } from '@/lib/models/preview'
import { useAssets } from '@/stores/assets'
import { trustShaders } from '@/lib/webgl'

/** A model to turn around with the mouse. It draws only while something moves. */
export function ModelPreview({ asset }: { asset: Asset }): React.JSX.Element {
  const { id, up, name, preview } = asset
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const opened = useAssets((state) => state.opened[id])
  const model = opened?.status === 'ready' ? opened.model : null
  // Opened again when it was closed to save memory.
  const closed = opened === undefined
  useEffect(() => void useAssets.getState().ensure(id), [id, closed])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !model) return
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: quality().smooth })
    trustShaders(renderer)
    renderer.toneMapping = NeutralToneMapping
    renderer.setPixelRatio(pixelRatio())
    const camera = new PerspectiveCamera(35, canvas.clientWidth / canvas.clientHeight)
    const distance = lookAt(camera, model)
    const scene = new Scene().add(assemble(model, up), lights())
    const orbit = new OrbitControls(camera, canvas)
    orbit.enablePan = false
    orbit.minDistance = distance / 8
    orbit.maxDistance = distance * 3
    const draw = (): void => renderer.render(scene, camera)
    const resize = new ResizeObserver(() => {
      renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
      camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
      camera.updateProjectionMatrix()
      draw()
    })
    resize.observe(canvas)
    orbit.addEventListener('change', draw)
    return () => {
      resize.disconnect()
      orbit.dispose()
      renderer.dispose()
    }
  }, [model, up])

  return (
    <div className="relative aspect-4/3 max-h-60 w-full overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,var(--color-raised),var(--color-abyss)_85%)]">
      {!model && <img src={preview} alt="" className="absolute inset-0 size-full object-contain" />}
      {/* A new surface for each model, because the old one can't be given back while it is in use. */}
      <canvas
        key={`${id} ${up}`}
        ref={canvasRef}
        role="img"
        aria-label={`${name} in 3D. Drag to turn it.`}
        className={`absolute inset-0 size-full cursor-grab active:cursor-grabbing ${model ? '' : 'invisible'}`}
      />
    </div>
  )
}
