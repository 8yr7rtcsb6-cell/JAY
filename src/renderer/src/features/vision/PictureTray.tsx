import { RECOMMENDED_VISION_MODEL } from '@shared/defaults'
import { parseCloudModel } from '@shared/providers'
import { Icon } from '@/components/Icon'
import { IconButton } from '@/components/IconButton'
import { ModelDownload } from '@/components/ModelDownload'
import { ModelOptions } from '@/components/ModelOptions'
import { pictureUrl } from '@/lib/camera'
import { destinationOf, viewerFor } from '@/lib/viewer'
import { ableTo, usePictures } from '@/stores/pictures'
import { useSystem } from '@/stores/system'

function Viewer({ pictures, documents }: { pictures: number; documents: number }): React.JSX.Element {
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const chosen = usePictures((state) => state.chosen)
  const able = ableTo(provider, pictures > 0)
  const viewer = viewerFor(chosen, settings, provider, able)
  const destination = viewer ? destinationOf(viewer, settings) : null
  const several = pictures + documents > 1
  const it = pictures > 0 && documents > 0 ? 'all of this' : pictures > 0 ? (several ? 'these pictures' : 'this picture') : `the text of ${several ? 'these documents' : 'this document'}`

  if (able.length === 0 && pictures === 0) {
    return <p className="min-w-0 flex-1 text-sm text-mute">{provider?.online ? 'There is no model to read this yet. Add one under Settings.' : 'To read documents on this computer, start Ollama.'}</p>
  }
  if (!provider?.vision.length && pictures > 0) {
    return (
      <div className="space-y-2.5">
        <p className="text-sm text-mute">
          {provider?.online
            ? `None of your models can look at pictures. ${RECOMMENDED_VISION_MODEL} can, is about 3.3 GB and runs on this computer.`
            : 'To look at pictures on this computer, start Ollama.'}
        </p>
        {provider?.online && <ModelDownload model={RECOMMENDED_VISION_MODEL} />}
      </div>
    )
  }
  return (
    <div className="min-w-0 flex-1 basis-72">
      <label className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-mute">Who may {pictures > 0 ? 'look' : 'read'}</span>
        <select
          value={viewer}
          onChange={(event) => usePictures.getState().choose(event.target.value)}
          className="field min-w-0 py-1! text-sm"
        >
          {!viewer && <option value="">Choose a model</option>}
          <ModelOptions only={able} />
        </select>
      </label>
      <p role="status" className={`mt-1.5 text-sm ${destination ? 'text-ink' : 'text-mute'}`}>
        {!viewer
          ? 'JAY sends nothing until you choose.'
          : destination
            ? `Sending this message sends ${it} to ${destination}. This permission counts once.`
            : `${several ? 'They stay' : 'It stays'} on this computer.`}
        {settings.mode === 'council' && viewer && ' This one model answers, not the council.'}
      </p>
    </div>
  )
}

/** Pictures and documents waiting to go along with the next message, and who gets to see them. */
export function PictureTray(): React.JSX.Element | null {
  const attached = usePictures((state) => state.attached)
  const pictures = usePictures((state) => state.pictures)
  const documents = usePictures((state) => state.documents)
  if (attached.length + documents.length === 0) return null
  const shown = attached.flatMap((id) => pictures.find((picture) => picture.id === id) ?? [])
  return (
    <section aria-label="Added to your message" className="flex animate-enter flex-wrap items-start gap-4">
      <ul className="flex flex-wrap gap-2">
        {documents.map(({ ref, name }) => (
          <li key={ref} className="flex max-w-72 animate-enter items-center gap-2 rounded-lg border border-line py-1 pr-1 pl-2.5">
            <Icon name="document" />
            <span className="truncate text-sm" title={name}>{name}</span>
            <IconButton icon="close" label={`Remove ${name}`} onClick={() => usePictures.getState().dropDocument(ref)} className="size-7!" />
          </li>
        ))}
        {shown.map((picture, index) => (
          <li key={picture.id} className="relative animate-enter">
            <img
              src={pictureUrl(picture)}
              alt={`Picture ${index + 1}`}
              className="h-16 rounded-lg border border-line object-contain"
            />
            <IconButton
              icon="close"
              label={`Remove picture ${index + 1}`}
              onClick={() => usePictures.getState().detach(picture.id)}
              className="absolute -top-2 -right-2 size-6! rounded-full! bg-raised text-ink"
            />
          </li>
        ))}
      </ul>
      <Viewer pictures={shown.length} documents={documents.length} />
    </section>
  )
}

/** What the send button says, so nobody sends a picture away without reading where it goes. */
export function useSendLabel(): string {
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const attached = usePictures((state) => state.attached.length > 0)
  const documents = usePictures((state) => state.documents.length > 0)
  const chosen = usePictures((state) => state.chosen)
  const viewer = attached || documents ? viewerFor(chosen, settings, provider, ableTo(provider, attached)) : ''
  const destination = viewer ? destinationOf(viewer, settings) : null
  return destination ? `Send with ${attached ? 'picture' : 'document'} to ${parseCloudModel(viewer)?.provider.company ?? destination}` : 'Send'
}
