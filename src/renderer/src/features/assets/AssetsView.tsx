import { useState } from 'react'
import type { Asset } from '@shared/assets'
import { Page } from '@/components/Page'
import { shownAssets, useAssets } from '@/stores/assets'
import { AssetDetails } from './AssetDetails'
import { startAssetDrag } from './dragAsset'
import { DropZone } from './DropZone'
import { FolderBar } from './FolderBar'
import { ImportButton } from './ImportButton'
import { ImportStatus } from './ImportStatus'
import { formatBytes } from './size'

const ORDERS = {
  newest: { label: 'Newest first', compare: (a: Asset, b: Asset) => b.addedAt - a.addedAt },
  name: { label: 'By name', compare: (a: Asset, b: Asset) => a.name.localeCompare(b.name, undefined, { numeric: true }) },
  detail: { label: 'Most detailed first', compare: (a: Asset, b: Asset) => b.stats.triangles - a.stats.triangles }
}
type Order = keyof typeof ORDERS

function Card({ asset, selected, onSelect }: { asset: Asset; selected: boolean; onSelect: () => void }): React.JSX.Element {
  const size = asset.files.reduce((sum, file) => sum + file.size, 0)
  return (
    <li>
      <button
        type="button"
        draggable
        aria-pressed={selected}
        onClick={onSelect}
        onDragStart={(event) => startAssetDrag(event, asset.id)}
        className="group w-full overflow-hidden rounded-xl border border-line bg-hull text-left transition hover:-translate-y-0.5 hover:border-mute aria-pressed:border-cyan"
      >
        <img src={asset.preview} alt="" draggable={false} className="aspect-4/3 w-full object-contain p-1" />
        <span className="block border-t border-line px-3 py-2">
          <span className="block truncate font-medium">{asset.name}</span>
          <span className="block text-sm text-mute">
            {asset.made?.by === 'cad' ? <span className="text-cyan">CAD design</span> : asset.format === 'gltf' ? 'glTF' : asset.format.toUpperCase()},{' '}
            {formatBytes(size)}
          </span>
        </span>
      </button>
    </li>
  )
}

/** The user's own 3D models. */
export function AssetsView(): React.JSX.Element {
  const assets = shownAssets(useAssets((state) => state.assets))
  const [folder, setFolder] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState<Order>('newest')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = assets.find(({ id }) => id === selectedId)
  const wanted = search.trim().toLowerCase()
  const shown = assets
    .filter((asset) => (folder === null || asset.folder === folder) && `${asset.name} ${asset.format}`.toLowerCase().includes(wanted))
    .toSorted(ORDERS[order].compare)

  return (
    <DropZone hint="Drop to add to your library" className="h-full">
      <Page
        title="Assets"
        description="JAY keeps an exact copy of every file."
        action={
          <ImportButton primary className="shrink-0">
            Import files
          </ImportButton>
        }
      >
        <ImportStatus className="mb-4" />
        {assets.length === 0 ? (
          <div className="grid h-3/5 place-items-center text-center">
            <div>
              <p className="text-lg">Drop STL, OBJ, GLB, glTF, PLY or STEP files here</p>
              <p className="mt-1 text-mute">A model with textures works best as a whole folder.</p>
            </div>
          </div>
        ) : (
          <div className="@container flex h-full min-h-0 gap-6">
            {/* Next to each other when there is room, otherwise the details take the place of the list. */}
            <div className={`min-w-0 flex-1 space-y-4 overflow-y-auto pt-0.5 pr-1 pb-6 ${selected ? 'hidden @xl:block' : ''}`}>
              <div className="flex gap-2">
                <input
                  type="search"
                  aria-label="Search models"
                  placeholder="Search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="field py-1.5!"
                />
                <select aria-label="Order" value={order} onChange={(event) => setOrder(event.target.value as Order)} className="field w-auto! py-1.5!">
                  {Object.entries(ORDERS).map(([key, { label }]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <FolderBar current={folder} onPick={setFolder} />
              {shown.length === 0 ? (
                <p className="py-8 text-center text-mute">
                  {wanted ? 'Nothing matches your search.' : 'This folder is empty. Drag models onto its name.'}
                </p>
              ) : (
                <ul aria-label="Models" className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
                  {shown.map((asset) => (
                    <Card
                      key={asset.id}
                      asset={asset}
                      selected={asset.id === selectedId}
                      onSelect={() => setSelectedId(asset.id === selectedId ? null : asset.id)}
                    />
                  ))}
                </ul>
              )}
            </div>
            {selected && <AssetDetails key={selected.id} asset={selected} onClose={() => setSelectedId(null)} />}
          </div>
        )}
      </Page>
    </DropZone>
  )
}
