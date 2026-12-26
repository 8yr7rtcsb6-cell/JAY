import type { VoiceFileId } from '@shared/voice'
import { Button } from '@/components/Button'
import { useVoiceFiles } from '@/stores/voiceFiles'

export const megabytes = (bytes: number): string => `${Math.round(bytes / 1e6)} MB`

interface Props {
  ids: VoiceFileId[]
  label: string
  primary?: boolean
  onDone?: () => void
}

/** Button that downloads speech models or voices and turns into their progress bar. */
export function VoiceDownload({ ids, label, primary, onDone }: Props): React.JSX.Element {
  const { current, error, install, cancel } = useVoiceFiles()

  if (current && ids.includes(current.id)) {
    const { completed, total } = current
    const share = total > 0 ? completed / total : 0
    return (
      <div className="flex min-w-52 items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="mb-1.5 text-sm text-mute tabular-nums">
            {total > 0 ? `${megabytes(completed)} of ${megabytes(total)}` : 'Starting'}
            {ids.length > 1 && `, ${ids.indexOf(current.id) + 1} of ${ids.length}`}
          </p>
          <div
            role="progressbar"
            aria-label={label}
            aria-valuenow={Math.round(share * 100)}
            className="h-1 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full origin-left bg-cyan transition-transform duration-300"
              style={{ transform: `scaleX(${share})` }}
            />
          </div>
        </div>
        <Button onClick={cancel} className="px-3! py-1.5! text-sm">
          Cancel
        </Button>
      </div>
    )
  }

  return (
    <div>
      <Button
        primary={primary}
        disabled={current !== null}
        onClick={() => void install(ids).then((done) => done && onDone?.())}
        className="px-3! py-1.5! text-sm"
      >
        {label}
      </Button>
      {error && ids.includes(error.id) && (
        <p role="alert" className="mt-2 max-w-sm text-sm text-amber select-text">
          {error.message}
        </p>
      )}
    </div>
  )
}
