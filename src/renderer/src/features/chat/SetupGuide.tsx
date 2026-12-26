import { RECOMMENDED_MODEL } from '@shared/defaults'
import type { AssistantErrorCode } from '@shared/types'
import { ModelDownload } from '@/components/ModelDownload'
import { useSystem } from '@/stores/system'

/** Shown in place of a reply when there is no local model to ask. */
export function SetupGuide({ code }: { code: AssistantErrorCode }): React.JSX.Element {
  const endpoint = useSystem((state) => state.settings.endpoint)
  const offline = code === 'offline'
  return (
    <div role="alert" className="prose-jay">
      <p>
        <strong>{offline ? 'I can’t reach Ollama.' : 'Ollama has no models yet.'}</strong>{' '}
        {offline
          ? `It runs my AI model for free on your computer. I looked for it at ${endpoint}.`
          : 'It’s running, and one download gets me talking.'}
      </p>
      {offline && (
        <p>
          Install it from{' '}
          <a href="https://ollama.com/download" target="_blank" rel="noreferrer">
            ollama.com/download
          </a>
          , or start it if you already have it.
        </p>
      )}
      {!offline && <ModelDownload model={RECOMMENDED_MODEL} />}
      <p>
        {offline
          ? 'I’ll notice when it’s running. Then try again below.'
          : 'It’s about 2.5 GB, and you only do this once. Then try again below.'}
      </p>
    </div>
  )
}
