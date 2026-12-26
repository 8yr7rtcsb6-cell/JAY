import { useEffect, useState } from 'react'
import { UNITS, type Asset, type AssetFormat, type Unit } from '@shared/assets'
import type { Vec3 } from '@shared/scene'
import { Button, ConfirmButton } from '@/components/Button'
import { exportModel } from '@/features/forge/export'
import { EXPORTS } from '@/features/forge/formats'
import { download } from '@/lib/download'
import { fitFor, objectsFor, realSize } from '@/lib/models/place'
import { projectsUsing, useAssets } from '@/stores/assets'
import { useCad } from '@/stores/cad'
import { useUi } from '@/stores/ui'
import { formatBytes } from './size'
import { ModelPreview } from './ModelPreview'

const UNIT_NAMES: Record<Unit, string> = { mm: 'Millimetres', cm: 'Centimetres', in: 'Inches', m: 'Metres' }
const number = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 2 : value < 100 ? 1 : 0 })

/** Says how much smaller or larger than in reality a model is placed. */
function describeFit(fit: number): string {
  const ratio = fit < 1 ? 1 / fit : fit
  return fit < 1 ? `Placed ${number(ratio)} times smaller, to fit the grid.` : `Placed ${number(ratio)} times larger, so you can see it.`
}

function Fact({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-mute">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  )
}

export function AssetDetails({ asset, onClose }: { asset: Asset; onClose: () => void }): React.JSX.Element {
  const { id, format, stats, files, unit, up, folder, warnings } = asset
  const { change, addToScene, remove, ensure } = useAssets.getState()
  const folders = useAssets((state) => state.folders)
  const opened = useAssets((state) => state.opened[id])
  const go = useUi((state) => state.go)
  const [name, setName] = useState(asset.name)
  const [notice, setNotice] = useState('')
  useEffect(() => setName(asset.name), [asset.name])

  const failed = opened?.status === 'failed' ? opened.message : null
  const fit = fitFor(asset)
  const designId = asset.made?.by === 'cad' ? asset.made.design : null
  const design = useCad((state) => state.designs.find((entry) => entry.id === designId))
  const isGltf = format === 'glb' || format === 'gltf'

  const rename = (): void => {
    if (!name.trim()) setName(asset.name)
    else if (name.trim() !== asset.name) void change({ id, name: name.trim() })
  }
  const convert = async (target: AssetFormat): Promise<void> => {
    setNotice('')
    try {
      const model = await ensure(id)
      if (!model) return
      const made = objectsFor(asset, model, [0, 0])
      // In its real size, unlike in the workspace.
      const grown = ([x, y, z]: Vec3): Vec3 => [x / fit, y / fit, z / fit]
      const objects = made.map(({ parent, ...object }, index) => ({
        ...object,
        id: String(index),
        parentId: parent === null ? null : String(parent),
        ...(parent === null
          ? { scale: grown(object.scale), position: grown(object.position) }
          : {})
      }))
      download(await exportModel(objects, target), `${asset.name}.${target}`)
    } catch (error) {
      console.error('Conversion failed', error)
      setNotice(`The ${target.toUpperCase()} file couldn’t be made.`)
    }
  }
  const saveOriginal = async (): Promise<void> => {
    setNotice('')
    const reply = await window.jay.assets.saveOriginal(id).catch(() => ({ ok: false as const, message: 'The file couldn’t be saved there.' }))
    if (!reply.ok) setNotice(reply.message)
  }
  const discard = (): void => {
    const users = projectsUsing(id)
    if (users.length > 0) return setNotice(`It’s part of ${users.join(', ')}. Remove it there first.`)
    onClose()
    void remove(id)
  }

  return (
    <aside aria-label={asset.name} className="w-full shrink-0 animate-enter space-y-4 overflow-y-auto pr-1 pb-6 @xl:w-72">
      <Button className="py-1.5! text-sm @xl:hidden" onClick={onClose}>
        All models
      </Button>
      <ModelPreview asset={asset} />
      <input
        aria-label="Name of the model"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={rename}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="field py-1.5! text-lg font-medium"
      />
      {failed ? (
        <p role="alert" className="text-amber">
          {failed}
        </p>
      ) : (
        <Button primary className="w-full" onClick={() => void addToScene(id).then((done) => done && go('studio'))}>
          Add to workspace
        </Button>
      )}
      {design && (
        <Button
          className="w-full"
          onClick={() => {
            useCad.getState().open(design.id)
            go('cad')
          }}
        >
          Edit in CAD
        </Button>
      )}
      <dl className="space-y-1.5 text-sm">
        <Fact label="Kind">{design ? 'Model of a CAD design' : asset.made?.by === 'blender' ? 'Mesh, edited with Blender' : 'Mesh'}</Fact>
        <Fact label="Real size">{realSize(asset).map(number).join(' × ')} mm</Fact>
        <Fact label="Parts">{stats.parts.toLocaleString()}</Fact>
        <Fact label="Triangles">{stats.triangles.toLocaleString()}</Fact>
        <Fact label="Textures">{stats.textures}</Fact>
        <Fact label={files.length === 1 ? 'Original' : 'Originals'}>
          {files.length > 1 && `${files.length} files, `}
          {formatBytes(files.reduce((sum, { size }) => sum + size, 0))}
        </Fact>
      </dl>
      {fit !== 1 && <p className="text-sm text-mute">{describeFit(fit)}</p>}
      {warnings.length > 0 && (
        <ul aria-label="What couldn’t be taken over" className="space-y-1 text-sm text-amber">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm text-mute">
        <label htmlFor="asset-folder">Folder</label>
        <select id="asset-folder" value={folder} onChange={(event) => void change({ id, folder: event.target.value })} className="field py-1! text-ink">
          <option value="">None</option>
          {folders.map((entry) => (
            <option key={entry}>{entry}</option>
          ))}
        </select>
        {!isGltf && (
          <>
            <label htmlFor="asset-unit">Unit in the file</label>
            <select id="asset-unit" value={unit} onChange={(event) => void change({ id, unit: event.target.value as Unit })} className="field py-1! text-ink">
              {(Object.keys(UNITS) as Unit[]).map((entry) => (
                <option key={entry} value={entry}>
                  {UNIT_NAMES[entry]}
                </option>
              ))}
            </select>
            <label htmlFor="asset-up">Up in the file</label>
            <select id="asset-up" value={up} onChange={(event) => void change({ id, up: event.target.value === 'z' ? 'z' : 'y' })} className="field py-1! text-ink">
              <option value="y">Y axis</option>
              <option value="z">Z axis</option>
            </select>
          </>
        )}
        {!failed && (
          <>
            <label htmlFor="asset-convert">Save a copy as</label>
            <select id="asset-convert" value="" onChange={(event) => void convert(event.target.value as AssetFormat)} className="field py-1! text-ink">
              <option value="" disabled>
                Choose a format
              </option>
              {EXPORTS.map(({ format: target, name: label }) => (
                <option key={target} value={target}>
                  {label}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      <div className="flex justify-between gap-2">
        <Button className="py-1.5! text-sm" onClick={() => void saveOriginal()}>
          Save original
        </Button>
        <ConfirmButton label="Delete" target={asset.name} onConfirm={discard} />
      </div>
      {notice && (
        <p role="alert" className="text-sm text-amber">
          {notice}
        </p>
      )}
    </aside>
  )
}
