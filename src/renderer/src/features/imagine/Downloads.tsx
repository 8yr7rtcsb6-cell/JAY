import { PACK_IDS, PACK_NAMES, type MediaState, type PackId } from '@shared/media'
import { Button, ConfirmButton } from '@/components/Button'
import { useMedia } from '@/stores/media'
import { useSystem } from '@/stores/system'
import { Bar } from './Bar'

const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(bytes < 1e9 ? 2 : 1)} GB`

export function DownloadProgress({ state }: { state: MediaState }): React.JSX.Element | null {
  const { download } = state
  if (!download) return null
  const { pack, completed, total } = download
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="mb-1.5 flex justify-between gap-4 text-sm text-mute tabular-nums">
          <span className="truncate">{completed < total ? `Downloading ${PACK_NAMES[pack]}` : `Checking ${PACK_NAMES[pack]}`}</span>
          <span className="shrink-0">
            {gigabytes(completed)} of {gigabytes(total)}
          </span>
        </p>
        <Bar label={`Downloading ${PACK_NAMES[pack]}`} done={total > 0 ? completed / total : 0} />
      </div>
      <Button onClick={() => void window.jay.media.cancelInstall()}>Stop</Button>
    </div>
  )
}

/** What is still needed for what the user wants to make. */
export function MissingDownloads({ state, missing }: { state: MediaState; missing: PackId[] }): React.JSX.Element {
  const install = useMedia((store) => store.install)
  const localOnly = useSystem((store) => store.settings.localOnly)
  if (state.download) return <DownloadProgress state={state} />
  const size = missing.reduce((sum, pack) => sum + state.sizes[pack], 0)
  return (
    <div className="space-y-3 rounded-xl border border-line p-4">
      <p>
        JAY makes these on your own computer, for free. It first needs {gigabytes(size)} from Hugging Face{missing.includes('engine') ? ' and GitHub' : ''}, once.
      </p>
      <p className="text-sm text-mute">You can stop and go on later. Afterwards it works without internet.</p>
      {localOnly && <p className="text-sm text-amber">Local-only mode is on, and it blocks downloads.</p>}
      <Button primary disabled={localOnly} onClick={() => void install(missing)}>
        Download {gigabytes(size)}
      </Button>
    </div>
  )
}

/** What is on the disk, and how to get the room back. */
export function InstalledDownloads({ state }: { state: MediaState }): React.JSX.Element | null {
  const removePack = useMedia((store) => store.removePack)
  const installed = PACK_IDS.filter((pack) => state.installed.includes(pack))
  if (installed.length === 0) return null
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-mute">Downloads on this computer</summary>
      <ul className="mt-2 divide-y divide-line">
        {installed.map((pack) => (
          <li key={pack} className="flex items-center justify-between gap-3 py-1.5">
            <span>
              {PACK_NAMES[pack].replace(/^the (\w)/, (_, letter: string) => letter.toUpperCase())} <span className="text-mute">{gigabytes(state.sizes[pack])}</span>
            </span>
            <ConfirmButton label="Remove" target={PACK_NAMES[pack]} onConfirm={() => void removePack(pack)} />
          </li>
        ))}
      </ul>
    </details>
  )
}
