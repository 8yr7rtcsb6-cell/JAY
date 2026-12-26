import { useLayoutEffect, useRef, useState } from 'react'
import { useKeyLabels } from '@/lib/keys'
import { useAdmin } from '@/stores/admin'
import { useAuth } from '@/stores/auth'
import { useSystem } from '@/stores/system'
import { SECTIONS } from '@/app/sections'
import { useUi } from '@/stores/ui'
import { openProblems, useUltron } from '@/stores/ultron'
import { IconButton } from './IconButton'
import { CRASHES } from '@shared/ultron'

const DAY_MS = 24 * 60 * 60_000

function Navigation(): React.JSX.Element {
  const section = useUi((state) => state.section)
  const go = useUi((state) => state.go)
  // The setup comes first. The window can still be moved and closed.
  const ready = useSystem((state) => state.settings.setupDone)
  const withKeys = useKeyLabels()
  const navRef = useRef<HTMLElement>(null)
  const [marker, setMarker] = useState({ left: 0, width: 0 })

  // The marker slides to the current tab, so it needs that tab's real position.
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const measure = (): void => {
      const tab = nav.querySelector<HTMLElement>('[aria-current]')
      // Security, ULTRON and Administration have no tab, so there is nothing to mark.
      setMarker((last) => (tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : { ...last, width: 0 }))
    }
    measure()
    const observer = new ResizeObserver(measure) // fires once fonts have loaded
    observer.observe(nav)
    return () => observer.disconnect()
  }, [section])

  return (
    <nav ref={navRef} aria-label="Sections" inert={!ready} className="no-drag relative flex">
      <span
        aria-hidden
        className="absolute inset-y-1.5 rounded-lg bg-raised transition-all duration-350 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
        style={marker}
      />
      {SECTIONS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-current={id === section ? 'page' : undefined}
          title={withKeys(label, `go:${id}`)}
          onClick={() => go(id)}
          className="relative h-12 px-[4.5px] text-[14px] whitespace-nowrap text-mute min-[1240px]:px-2 min-[1480px]:px-3 min-[1480px]:text-base transition-colors hover:text-ink aria-[current]:text-cyan"
        >
          {label}
        </button>
      ))}
    </nav>
  )
}

/** The system draws them on a Mac. */
export function WindowButtons(): React.JSX.Element | null {
  if (window.jay.platform === 'darwin') return null
  return (
    <div className="flex shrink-0">
      <IconButton icon="minimize" label="Minimize" onClick={() => void window.jay.window.action('minimize')} />
      <IconButton icon="maximize" label="Maximize" onClick={() => void window.jay.window.action('toggle-maximize')} />
      <IconButton icon="close" label="Close" onClick={() => void window.jay.window.action('close')} />
    </div>
  )
}

export function TitleBar(): React.JSX.Element {
  const isMac = window.jay.platform === 'darwin'
  const saveFailed = useUi((state) => state.saveFailed)

  const localOnly = useSystem((state) => state.settings.localOnly)
  const ready = useSystem((state) => state.settings.setupDone)
  const section = useUi((state) => state.section)
  const signOut = useAuth((state) => state.signOut)
  const email = useAuth((state) => state.state?.me?.email ?? '')
  const isBroken = useUltron(({ state }) => state !== null && openProblems(state.problems).some(({ id, kind, last }) => CRASHES.includes(kind) && Date.now() - last < DAY_MS && !state.repairs.some((repair) => repair.problem === id && repair.state === 'watching')))
  const isOnlineAdmin = useAdmin((state) => (state.standing?.role ?? null) !== null)
  const isAdmin = useAuth((state) => state.state?.me?.role === 'admin')

  return (
    <header className={`drag flex h-12 items-center pr-2 ${isMac ? 'pl-24' : 'pl-5'}`}>
      <h1 className="font-wide mr-3 text-lg min-[1240px]:mr-5 font-bold text-cyan">JAY</h1>
      <Navigation />
      {localOnly && (
        <button type="button" title="Nothing leaves this computer. Click to change that." onClick={() => useUi.getState().openSettings('privacy')} className="no-drag ml-1.5 shrink-0 rounded-full border border-cyan/50 px-2 py-0.5 text-[12px] whitespace-nowrap text-cyan transition hover:bg-raised">
          Local only
        </button>
      )}
      <p role="status" className="ml-auto truncate pl-3 empty:hidden text-sm text-amber">
        {saveFailed && 'Changes not saved'}
      </p>
      <div className="ml-auto flex shrink-0">
        {isOnlineAdmin && ready && (
          // No room for it in the smallest window. Settings has a button for it too.
          <span className="max-[1160px]:hidden">
            <IconButton icon="people" label="Administration" pressed={section === 'admin'} onClick={() => useUi.getState().go('admin')} />
          </span>
        )}
        {isAdmin && ready && (
          <span className="relative">
            <IconButton icon="pulse" label={isBroken ? 'ULTRON, something broke' : 'ULTRON'} pressed={section === 'ultron'} onClick={() => useUi.getState().go('ultron')} />
            {isBroken && <span aria-hidden className="pointer-events-none absolute top-1.5 right-1.5 size-2 rounded-full bg-amber" />}
          </span>
        )}
        {isAdmin && ready && <IconButton icon="shield" label="Security" pressed={section === 'security'} onClick={() => useUi.getState().go('security')} />}
        <IconButton icon="lock" label={`Sign out ${email}`} onClick={() => void signOut()} />
        <WindowButtons />
      </div>
    </header>
  )
}
