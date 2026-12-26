import { useEffect, useState } from 'react'
import { SHARE_MINUTES, type ScreenSource } from '@shared/computer'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import { formatWhen } from '@/lib/time'
import { viewerFor } from '@/lib/viewer'
import { useComputer } from '@/stores/computer'
import { useSystem } from '@/stores/system'

/** Lets the user pick what JAY may look at. Nothing is looked at before that, apart from these previews. */
export function ScreenPicker(): React.JSX.Element | null {
  const picking = useComputer((state) => state.picking)
  const problem = useComputer((state) => state.problem)
  const allowed = useComputer(({ state }) => state?.permissions.screen === 'ask' && !state.paused)
  const paused = useComputer(({ state }) => state?.paused === true)
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const [sources, setSources] = useState<ScreenSource[] | null>(null)
  const [chosen, setChosen] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const { look, share, change, openPicker } = useComputer.getState()
  // A picture with every message is only for a model on this computer. Anywhere else, the user decides each time.
  const canShare = viewerFor('', settings, provider) !== ''

  useEffect(() => {
    if (!picking || !allowed) return
    let current = true
    setSources(null)
    setChosen('')
    setFailure(null)
    void window.jay.computer.screens().then((reply) => {
      if (!current) return
      if (reply.ok) setSources(reply.value)
      else setFailure(reply.message)
    })
    return () => {
      current = false
    }
  }, [picking, allowed, round])

  if (!picking) return problem ? <p role="alert" className="animate-enter text-sm text-amber">{problem}</p> : null
  return (
    <section
      aria-label="Show JAY your screen"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        openPicker(false)
      }}
      className="max-h-[max(13rem,calc(100vh-34rem))] animate-enter overflow-y-auto rounded-xl border border-line bg-hull p-4"
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-medium">Show JAY your screen</h3>
          <p className="text-sm text-mute">Pick a screen or window. The picture waits beside your message until you send it, and is never saved.</p>
        </div>
        <IconButton icon="close" label="Close" onClick={() => openPicker(false)} className="-mt-1 -mr-1 shrink-0" />
      </header>
      {!allowed ? (
        paused ? <p className="text-sm">You paused JAY’s access to this computer. You can end that under Computer.</p> : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-56 text-sm">JAY can’t see your screen now. If you turn this on, it still sees only what you pick here.</p>
            <Button primary className="text-sm" onClick={() => void change({ type: 'permission', id: 'screen', level: 'ask' })}>Turn on</Button>
          </div>
        )
      ) : (
        <>
          {!sources && !failure && <p className="animate-pulse text-sm text-mute">Looking for windows…</p>}
          {sources?.length === 0 && <p className="text-sm text-mute">There is no screen or window that JAY could see.</p>}
          {sources && sources.length > 0 && (
            <ul aria-label="Screens and windows" className="-m-1 flex flex-wrap gap-2 p-1">
              {sources.map(({ id, name, preview }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-pressed={id === chosen}
                    onClick={() => setChosen(id)}
                    className="w-40 rounded-lg border border-line p-1.5 text-left transition hover:border-mute aria-pressed:border-cyan aria-pressed:bg-raised"
                  >
                    <img src={`data:image/jpeg;base64,${preview}`} alt="" className="h-22 w-full rounded object-contain" />
                    <span className="mt-1 block truncate text-sm" title={name}>{name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(failure ?? problem) && <p role="alert" className="mt-2 text-sm text-amber">{failure ?? problem}</p>}
          {(sources ?? failure) && (
            <div className="sticky -bottom-4 -mb-4 flex flex-wrap items-center gap-2 bg-hull py-3">
              {sources && sources.length > 0 && (
                <Button primary className="text-sm" disabled={!chosen} onClick={() => void look(chosen)}>Take one picture</Button>
              )}
              {sources && sources.length > 0 && canShare && (
                <Button className="text-sm" disabled={!chosen} onClick={() => void share(chosen)}>With every message for {SHARE_MINUTES} minutes</Button>
              )}
              <button type="button" onClick={() => setRound(round + 1)} className="rounded-lg px-3 py-2 text-sm text-mute transition hover:bg-raised hover:text-ink">Look again</button>
            </div>
          )}
        </>
      )}
      {!allowed && problem && <p role="alert" className="mt-2 text-sm text-amber">{problem}</p>}
    </section>
  )
}

/** Stays in sight for as long as JAY may look. */
export function SharingBar(): React.JSX.Element | null {
  const sharing = useComputer(({ state }) => state?.sharing ?? null)
  const [, again] = useState(0)
  const left = sharing ? sharing.until - Date.now() : 0
  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => again((count) => count + 1), left + 50)
    return () => clearTimeout(timer)
  }, [left])
  if (!sharing || left <= 0) return null
  return (
    <div role="status" className="flex animate-enter items-center gap-3 rounded-xl border border-cyan/50 py-1.5 pr-1.5 pl-3.5 text-sm">
      <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-cyan" />
      <p className="min-w-0 flex-1">
        JAY looks at <span className="wrap-anywhere">“{sharing.name}”</span> with each message until {formatWhen(sharing.until)}.
      </p>
      <Button className="shrink-0 py-1.5! text-sm" onClick={() => void useComputer.getState().share(null)}>Stop</Button>
    </div>
  )
}
