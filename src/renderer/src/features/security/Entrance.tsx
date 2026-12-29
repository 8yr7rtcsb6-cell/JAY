import { useEffect, useMemo, useState } from 'react'
import { WindowButtons } from '@/components/WindowButtons'
import { onDemand } from '@/lib/onDemand'
import { flushPersist } from '@/lib/persist'
import { useAuth } from '@/stores/auth'
import { DoorPage, type DoorWays } from '../door/DoorPage'

const App = onDemand(async () => (await import('@/app/App')).App)

/** No saved work is loaded before somebody is signed in, and the main process wouldn't answer either. */
export function Entrance(): React.JSX.Element | null {
  const { state, code, scope, busy, isWaiting, notice, load, forgetCode, register, signIn, recover, forgot, newPassword, bring, cancel, clear } = useAuth()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    load().then(
      // Whoever sees the sign-in or JAY itself has a version that works.
      () => window.jay.ultron.ready(),
      () => setFailed(true)
    )
    // The program itself is read while the password is typed, so signing in doesn't wait for it.
    App.prepare().catch(() => undefined)
    return window.jay.auth.onEnding(() => {
      void flushPersist().finally(() => window.jay.auth.flushed())
    })
  }, [load])
  const ways = useMemo<DoorWays>(() => ({ register, signIn, recover, forgot, newPassword, bring, cancel, clear }), [register, signIn, recover, forgot, newPassword, bring, cancel, clear])

  if (state?.me && !code) return <App.View />
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <header className="drag flex h-12 items-center justify-end pr-2">
        <WindowButtons />
      </header>
      {failed ? (
        <main className="grid place-items-center p-8">
          <p role="alert" className="text-amber">JAY couldn’t read its accounts, so it stopped. Restart to try again.</p>
        </main>
      ) : (
        state && (
          <DoorPage
            door={state.door}
            busy={busy}
            notice={notice}
            isWaiting={isWaiting}
            ways={ways}
            mayRegister={state.mayRegister}
            {...(state.first
              ? { welcome: `Use the account you have from another computer, or create one. The first account here is this computer’s administrator.${state.hasOldWork ? ' The work you already have moves into it and is encrypted.' : ''}` }
              : {})}
            code={code ? { text: code, scope, onDone: forgetCode } : null}
          />
        )
      )}
    </div>
  )
}
