import type { MediaItem } from '@shared/media'
import { levelsOf } from '@shared/media'
import { Button, ConfirmButton } from '@/components/Button'
import { formatBytes } from '@/features/assets/size'
import { useMedia } from '@/stores/media'
import { formatTime } from './time'
import { useInView } from './useInView'
import { useMediaFile } from './useMediaFile'

export function Result({ item }: { item: MediaItem }): React.JSX.Element {
  const ref = useInView<HTMLElement>()
  const { edit, remove, save, select } = useMedia.getState()
  const { url, error } = useMediaFile(item, 'content')
  const { id, kind, prompt, width, height, seconds, level, took, bytes, from } = item
  return (
    <article ref={ref} aria-label={prompt} className="animate-enter space-y-4 pb-6">
      <Button className="py-1.5! text-sm" onClick={() => select(null)}>
        All pictures and videos
      </Button>
      {/* As large as the window allows, without cutting anything off. */}
      <div className="grid place-items-center overflow-hidden rounded-xl bg-hull" style={{ aspectRatio: `${width} / ${height}`, maxHeight: '62vh' }}>
        {error ? (
          <p role="alert" className="p-6 text-amber">
            {error}
          </p>
        ) : (
          url &&
          (kind === 'picture' ? (
            <img src={url} alt={prompt} className="max-h-[62vh] max-w-full object-contain" />
          ) : (
            <video src={url} aria-label={prompt} controls loop autoPlay muted playsInline className="max-h-[62vh] max-w-full" />
          ))
        )}
      </div>
      <p className="max-w-prose select-text">{prompt}</p>
      <p className="text-sm text-mute">
        Made with AI on this computer in {formatTime(took)}. {levelsOf(kind).find((entry) => entry.id === level)?.name}, {width} × {height}
        {kind === 'video' ? `, ${seconds} seconds without sound` : ''}, {formatBytes(bytes)}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button primary onClick={() => void save(id)}>
          Save a copy
        </Button>
        {kind === 'picture' && <Button onClick={() => edit({ kind: 'video', from: id, prompt, shape: width > height ? 'wide' : width < height ? 'tall' : 'square' })}>Make it move</Button>}
        <Button onClick={() => edit({ kind, prompt, from })}>Use the words again</Button>
        <ConfirmButton label="Delete" target={prompt} onConfirm={() => void remove(id)} />
      </div>
    </article>
  )
}
