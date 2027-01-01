import { useEffect } from 'react'
import type { MediaItem } from '@shared/media'
import { Icon } from '@/components/Icon'
import { Page } from '@/components/Page'
import { useMedia } from '@/stores/media'
import { Making } from './Making'
import { MakeForm } from './MakeForm'
import { Result } from './Result'
import { useMediaFile } from './useMediaFile'

function Card({ item, onOpen }: { item: MediaItem; onOpen: () => void }): React.JSX.Element {
  const { url } = useMediaFile(item, 'preview')
  return (
    <li>
      <button type="button" title={item.prompt} aria-label={`${item.kind === 'video' ? 'Video' : 'Picture'}: ${item.prompt}`} onClick={onOpen} className="group relative block aspect-square w-full overflow-hidden rounded-xl border border-line bg-hull transition hover:border-mute">
        {url && <img src={url} alt="" draggable={false} className="size-full object-cover transition group-hover:scale-103" />}
        {item.kind === 'video' && (
          <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-abyss/80 py-0.5 pr-2 pl-1 text-sm">
            <Icon name="play" /> {item.seconds} s
          </span>
        )}
      </button>
    </li>
  )
}

/** Pictures and videos from words, made on this computer. */
export function ImagineView(): React.JSX.Element {
  const { state, selected, error, load, select } = useMedia()
  useEffect(() => void load(), [load])
  const item = state?.items.find(({ id }) => id === selected)
  return (
    <Page title="Imagine" description="Pictures and videos from your words, made on this computer.">
      {!state ? (
        error && (
          <p role="alert" className="text-amber">
            {error}
          </p>
        )
      ) : (
        <div className="@container">
          <div className="grid gap-6 @3xl:grid-cols-[20rem_minmax(0,1fr)]">
            <div>{state.unsupported ? <p className="text-mute">{state.unsupported}</p> : <MakeForm state={state} />}</div>
            {/* Above the form when there is no room beside it, so that nobody has to look for it. */}
            <div className={`min-w-0 ${item || state.progress ? 'order-first @3xl:order-none' : ''}`}>
              {state.progress && <Making progress={state.progress} />}
              {item ? (
                <Result key={item.id} item={item} />
              ) : state.items.length === 0 ? (
                !state.progress && <p className="py-10 text-center text-mute">What you make appears here. Your words stay with it, so you can use them again.</p>
              ) : (
                <ul aria-label="Pictures and videos" className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
                  {state.items.map((entry) => (
                    <Card key={entry.id} item={entry} onOpen={() => select(entry.id)} />
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
