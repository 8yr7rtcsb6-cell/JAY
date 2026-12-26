import { useMemo, useState } from 'react'
import type { AssetFormat } from '@shared/assets'
import { Button } from '@/components/Button'
import { download } from '@/lib/download'
import { ModelError } from '@/lib/models/model'
import { useAssets } from '@/stores/assets'
import { useProjects } from '@/stores/projects'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { exportModel, measure } from './export'
import { EXPORTS } from './formats'

/** Turns the open project into a file. */
export function ForgePanel(): React.JSX.Element {
  const objects = useStudio((state) => state.objects)
  const projectName = useProjects(
    ({ projects, currentId }) => projects.find(({ id }) => id === currentId)?.name ?? 'model'
  )
  const go = useUi((state) => state.go)
  const [error, setError] = useState('')
  const opened = useAssets((state) => state.opened)
  const stats = useMemo(() => measure(objects), [objects, opened])

  const save = async (format: AssetFormat): Promise<void> => {
    setError('')
    try {
      download(await exportModel(objects, format), `${projectName}.${format}`)
    } catch (cause) {
      console.error('Export failed', cause)
      setError(cause instanceof ModelError ? cause.message : `The ${format.toUpperCase()} file couldn’t be made.`)
    }
  }

  return (
    <section aria-label="Export" className="max-w-3xl animate-enter">
      <h3 className="font-wide text-lg font-semibold">{projectName}</h3>
      {stats.shapes === 0 ? (
        <>
          <p className="mt-1 text-mute">There’s nothing to export yet. Build something first.</p>
          <Button primary onClick={() => go('studio')} className="mt-4">
            Open Studio
          </Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-mute tabular-nums">
            {stats.size.map((value) => Math.round(value * 10) / 10).join(' × ')} mm,{' '}
            {stats.shapes} {stats.shapes === 1 ? 'shape' : 'shapes'},{' '}
            {stats.triangles.toLocaleString()} triangles
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 @2xl:grid-cols-3">
            {EXPORTS.map(({ format, name, use }) => (
              <Button key={format} onClick={() => void save(format)} className="text-left">
                <span className="block font-medium">Export {name}</span>
                <span className="block text-sm text-mute">{use}</span>
              </Button>
            ))}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-amber">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  )
}
