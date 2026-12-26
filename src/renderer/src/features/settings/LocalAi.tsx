import { useState } from 'react'
import { RECOMMENDED_MODEL } from '@shared/defaults'
import { isModelName } from '@shared/models'
import { ModelDownload } from '@/components/ModelDownload'
import { LocalModelSelect } from '@/components/ModelSelect'
import { useSystem } from '@/stores/system'
import { EndpointField, Group } from './fields'

function Models(): React.JSX.Element {
  const provider = useSystem((state) => state.provider)
  const [name, setName] = useState<string>(RECOMMENDED_MODEL)
  if (!provider?.online) {
    return (
      <p className="text-mute">
        Start Ollama to choose and download models. If you don’t have it yet, get it free from{' '}
        <a href="https://ollama.com/download" target="_blank" rel="noreferrer" className="text-cyan underline underline-offset-3">
          ollama.com/download
        </a>
        .
      </p>
    )
  }
  const wanted = name.trim()
  return (
    <>
      <div>
        Preferred local model
        <LocalModelSelect label="Preferred local model" className="mt-1.5" />
      </div>
      <label className="block">
        Get another model
        <input value={name} spellCheck={false} onChange={(event) => setName(event.target.value)} className="field mt-1.5" />
        <span className="mt-1.5 block text-sm text-mute">
          Any name from{' '}
          <a href="https://ollama.com/library" target="_blank" rel="noreferrer" className="text-cyan underline underline-offset-3">
            ollama.com/library
          </a>
          . Cloud models are left out, because they don’t run on your computer.
        </span>
      </label>
      {provider.models.includes(wanted) ? <p className="text-mute">{wanted} is installed.</p> : isModelName(wanted) && <ModelDownload model={wanted} />}
    </>
  )
}

export function LocalAi(): React.JSX.Element {
  const online = useSystem((state) => state.provider?.online ?? false)
  return (
    <Group>
      <EndpointField label="Ollama address" setting="endpoint" online={online} />
      <Models />
    </Group>
  )
}
