import { Button } from './Button'
import { useDownloads } from '@/stores/downloads'

const gigabytes = (bytes: number): string => (bytes / 1e9).toFixed(1)

/** Button that downloads one model through Ollama and turns into its progress bar. */
export function ModelDownload({ model }: { model: string }): React.JSX.Element {
  const download = useDownloads()
  const mine = download.model === model

  if (mine && download.running) {
    const { completed, total, cancel } = download
    const share = total > 0 ? completed / total : 0
    return (
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="mb-1.5 flex justify-between gap-4 text-sm text-mute tabular-nums">
            <span className="truncate">Downloading {model}</span>
            <span className="shrink-0">
              {total > 0 ? `${gigabytes(completed)} of ${gigabytes(total)} GB` : 'Starting'}
            </span>
          </p>
          <div
            role="progressbar"
            aria-label={`Downloading ${model}`}
            aria-valuenow={Math.round(share * 100)}
            className="h-1 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full origin-left bg-cyan transition-transform duration-300"
              style={{ transform: `scaleX(${share})` }}
            />
          </div>
        </div>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    )
  }

  return (
    <div>
      <Button primary disabled={download.running} onClick={() => download.start(model)}>
        Download {model}
      </Button>
      {mine && download.error && (
        <p role="alert" className="mt-2 text-sm text-amber select-text">
          {download.error}
        </p>
      )}
    </div>
  )
}
