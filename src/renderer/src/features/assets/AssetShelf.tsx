import { shownAssets, useAssets } from '@/stores/assets'
import { startAssetDrag } from './dragAsset'
import { ImportButton } from './ImportButton'

/** The user's models inside the workspace: click to add one, or drag it to where it should go. */
export function AssetShelf(): React.JSX.Element {
  const assets = shownAssets(useAssets((state) => state.assets))
  const addToScene = useAssets((state) => state.addToScene)
  return (
    <section aria-label="Your models" className="glass flex max-w-full animate-enter items-center gap-1 p-1.5">
      {assets.length > 0 ? (
        <ul className="flex min-w-0 flex-1 overflow-x-auto">
          {assets.map(({ id, name, preview }) => (
            <li key={id} className="shrink-0">
              <button
                type="button"
                draggable
                title={`Add ${name}, or drag it into the workspace`}
                onClick={() => void addToScene(id)}
                onDragStart={(event) => startAssetDrag(event, id)}
                className="w-20 rounded-lg p-1 text-xs text-mute transition hover:bg-raised hover:text-cyan"
              >
                <img src={preview} alt="" draggable={false} className="aspect-4/3 w-full object-contain" />
                <span className="block truncate">{name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex-1 px-3 text-sm text-mute">Drop STL, OBJ, GLB, glTF or PLY files into the workspace, or pick them here.</p>
      )}
      <ImportButton place className="shrink-0">
        Import
      </ImportButton>
    </section>
  )
}
