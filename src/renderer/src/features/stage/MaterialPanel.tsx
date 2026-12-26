import type { Material, SceneObject } from '@shared/scene'
import { Button } from '@/components/Button'
import { Slider } from '@/components/Slider'
import { Switch } from '@/components/Switch'
import { fieldsOf } from '@/lib/models/materials'
import { useStudio } from '@/stores/studio'
import { importedBody } from './body'
import { ColorField } from './ColorField'
import { FINISH_CHOICES, OBJECT_COLORS } from './objects'

const percent = (value: number): string => `${Math.round(value * 100)}%`

/** Shows the first shape's material and changes all of them. */
export function MaterialPanel({ shapes }: { shapes: SceneObject[] }): React.JSX.Element | null {
  const paint = useStudio((state) => state.paint)
  const repaint = useStudio((state) => state.repaint)
  const [first] = shapes
  if (!first) return null
  const has = (material: Partial<Material>): boolean =>
    Object.entries(material).every(([key, value]) =>
      shapes.every((shape) => Object.entries(shape).some(([name, now]) => name === key && now === value))
    )

  const originals = shapes.flatMap((shape) => {
    const body = importedBody(shape)
    return body ? [{ id: shape.id, material: fieldsOf(body.material) }] : []
  })
  const isOriginal = originals.every(({ id, material }) => {
    const shape = shapes.find((entry) => entry.id === id)
    return shape && Object.entries(material).every(([key, value]) => shape[key as keyof Material] === value)
  })

  return (
    <section aria-label="Material" className="space-y-3 p-3 text-sm">
      <div className="flex items-center justify-between">
        <div role="radiogroup" aria-label="Colour" className="flex gap-1.5">
          {OBJECT_COLORS.map((color, index) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-label={`Colour ${index + 1}`}
              aria-checked={has({ color })}
              onClick={() => has({ color }) || paint({ color })}
              style={{ backgroundColor: color }}
              className="size-5.5 rounded-full border-3 border-hull transition hover:scale-115 aria-checked:outline-2 aria-checked:outline-ink"
            />
          ))}
        </div>
        <ColorField label="Any colour" value={first.color} onChange={(color) => paint({ color })} />
      </div>
      <div className="grid grid-cols-4 gap-1">
        {FINISH_CHOICES.map(({ label, material }) => (
          <button
            key={label}
            type="button"
            aria-pressed={has(material)}
            onClick={() => has(material) || paint(material)}
            className="rounded-lg bg-raised py-1 text-mute transition hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan"
          >
            {label}
          </button>
        ))}
      </div>
      <Slider label="Opacity" min={0.05} value={first.opacity} show={percent} onChange={(opacity) => paint({ opacity })} />
      <Slider label="Roughness" value={first.roughness} show={percent} onChange={(roughness) => paint({ roughness })} />
      <Slider label="Metal" value={first.metalness} show={percent} onChange={(metalness) => paint({ metalness })} />
      <Switch label="Wireframe" checked={has({ wireframe: true })} onChange={(wireframe) => paint({ wireframe })} />
      {originals.length > 0 && !isOriginal && (
        <Button onClick={() => repaint(originals)} className="w-full py-1.5!">
          Original material
        </Button>
      )}
    </section>
  )
}
