import type { SceneObject } from '@shared/scene'
import { Button } from '@/components/Button'
import { useAssets } from '@/stores/assets'
import { useCad } from '@/stores/cad'
import { useUi } from '@/stores/ui'
import { withContents } from './tree'

/** Whether something is an editable design or only triangles. */
export function Origin({ objects, object }: { objects: SceneObject[]; object: SceneObject }): React.JSX.Element | null {
  const assets = useAssets((state) => state.assets)
  const designs = useCad((state) => state.designs)
  const go = useUi((state) => state.go)
  const sources = withContents(objects, [object.id]).flatMap(({ source }) => assets.find(({ id }) => id === source?.asset) ?? [])
  const [first] = sources
  if (!first) return null
  const { made } = first
  // A group may hold models from different places.
  if (sources.some((asset) => JSON.stringify(asset.made) !== JSON.stringify(made))) return null
  const design = made?.by === 'cad' ? designs.find(({ id }) => id === made.design) : undefined
  if (made?.by !== 'cad') {
    return <p className="text-sm text-mute">{made ? 'Mesh, edited with Blender' : 'Mesh from a file'}</p>
  }
  if (!design) return <p className="text-sm text-mute">Mesh. The CAD design behind it was deleted.</p>
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-cyan">CAD design</span>
      <Button
        className="py-1!"
        onClick={() => {
          if (useCad.getState().currentId !== design.id) useCad.getState().open(design.id)
          go('cad')
        }}
      >
        Edit in CAD
      </Button>
    </div>
  )
}
