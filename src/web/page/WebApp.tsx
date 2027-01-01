import { useCallback, useEffect, useMemo, useState } from 'react'
import { LOGINS, type LoginId } from '@shared/account'
import { ADMIN_ROLES } from '@shared/admin'
import type { WorkReply } from '@shared/engineering'
import { accessFor, PLAN_SHORT } from '@shared/plans'
import { Button } from '@/components/Button'
import { SubTabs } from '@/components/SubTabs'
import { AdminView } from '@/features/admin/AdminView'
import { DoorPage, type DoorWays } from '@/features/door/DoorPage'
import { AccountPage } from './AccountPage'
import { server, whenEnded, type Arrival, type Me } from './server'

const DOWNLOADS = 'https://github.com/8yr7rtcsb6-cell/jay/releases/latest'

const kindOf = ({ standing }: Me): string => (standing?.role ? ADMIN_ROLES[standing.role] : PLAN_SHORT[accessFor({ now: Date.now(), standing, picked: 'community' }).plan])

/** The code a link in an email, Google or Apple came back with. It is taken out of the address at once. */
function takeCode(): { code: string | null; problem: string | null } {
  const url = new URL(location.href)
  const inHash = new URLSearchParams(url.hash.slice(1))
  const found = { code: url.searchParams.get('code'), problem: url.searchParams.get('error') ?? inHash.get('error') }
  if (url.search || url.hash) history.replaceState(null, '', '/')
  return found
}
const back = takeCode()

export function WebApp(): React.JSX.Element | null {
  /** Undefined until the server was asked. */
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [mustSet, setMustSet] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [isWaiting, setWaiting] = useState(false)
  const [notice, setNotice] = useState('')
  const [logins, setLogins] = useState<LoginId[]>([])
  const [tab, setTab] = useState<'admin' | 'account'>('admin')

  const arrive = useCallback((reply: WorkReply<Arrival>): void => {
    if (!reply.ok) return setNotice(reply.message)
    setMe(reply.value.me)
    setCode(reply.value.recovery)
    setMustSet(reply.value.mustSetPassword)
  }, [])
  const refresh = useCallback(async (): Promise<void> => {
    const reply = await server.me()
    setMe(reply.ok ? reply.value : null)
  }, [])
  const leave = useCallback((text = ''): void => {
    setMe(null)
    setMustSet(false)
    setNotice(text)
  }, [])

  useEffect(() => {
    whenEnded(() => leave('Your sign-in ended. Sign in again.'))
    void (async () => {
      if (back.problem) setNotice(back.problem === 'access_denied' ? 'That link is too old, was used already, or you cancelled. Try again.' : 'That didn’t work. Try again.')
      if (back.code) {
        const code = back.code
        back.code = null
        const reply = await server.finish(code)
        if (reply.ok && reply.value !== 'confirmed') return arrive({ ok: true, value: reply.value })
        if (!reply.ok) setNotice(reply.message)
        else setTab('account')
      }
      await refresh()
    })()
    void server.logins().then((reply) => reply.ok && setLogins(reply.value))
  }, [arrive, leave, refresh])

  const ways = useMemo<DoorWays>(() => {
    const run = async <T,>(work: () => Promise<WorkReply<T>>, done: (reply: WorkReply<T>) => void): Promise<void> => {
      setBusy(true)
      setNotice('')
      done(await work())
      setBusy(false)
    }
    const failed = (reply: WorkReply<unknown>): boolean => {
      if (!reply.ok) setNotice(reply.message)
      return !reply.ok
    }
    return {
      signIn: (input) => run(() => server.signIn(input), arrive),
      register: (input) => run(() => server.register(input), arrive),
      recover: (input) => run(() => server.recover(input), arrive),
      forgot: (input) => run(() => server.sendLink({ ...input, forgot: true }), (reply) => failed(reply) || setWaiting(true)),
      newPassword: (next) => run(() => server.setPassword({ password: '', next }), (reply) => failed(reply) || setMustSet(false)),
      bring: async () => undefined,
      cancel: async () => {
        setWaiting(false)
        setNotice('')
        if (!mustSet) return
        await server.signOut()
        leave()
      },
      clear: () => setNotice('')
    }
  }, [arrive, leave, mustSet])

  if (me === undefined) return null
  if (!me || code || mustSet) {
    return (
      <div className="grid h-full">
        <DoorPage
          isWeb
          door={{ email: mustSet ? (me?.email ?? '') : '', remember: false, ask: mustSet ? 'new' : null }}
          busy={busy}
          notice={notice}
          isWaiting={isWaiting && !me}
          ways={ways}
          mayRegister
          code={code ? { text: code, scope: 'online', onDone: () => setCode(null) } : null}
          more={
            <div className="space-y-4">
              {logins.length > 0 && (
                <div className="flex gap-2">
                  {logins.map((id) => (
                    <Button key={id} className="flex-1" onClick={() => void server.addressFor(id, false).then((reply) => (reply.ok ? location.assign(reply.value) : setNotice(reply.message)))}>
                      Continue with {LOGINS[id]}
                    </Button>
                  ))}
                </div>
              )}
              <p className="text-mute">
                No JAY on this computer yet?{' '}
                <a href={DOWNLOADS} rel="noreferrer" className="text-cyan underline underline-offset-4">
                  Download JAY
                </a>
              </p>
            </div>
          }
        />
      </div>
    )
  }
  const isAdmin = me.standing?.role != null && !me.standing.suspended
  const shown = isAdmin ? tab : 'account'
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-6 py-3">
        <h1 className="font-wide text-2xl font-bold text-cyan">JAY {isAdmin && <span className="text-ink">ADMIN</span>}</h1>
        {isAdmin && <SubTabs label="Pages" tabs={[{ id: 'admin', label: 'Administration' }, { id: 'account', label: 'Your account' }]} value={shown} onChange={setTab} />}
        <span className="ml-auto min-w-0 truncate text-sm text-mute">{[me.email, kindOf(me)].filter((part) => part).join(', ')}</span>
        <Button onClick={() => void server.signOut().then(() => leave())}>Sign out</Button>
      </header>
      <main className="mx-auto min-h-0 w-full max-w-5xl pt-2">{shown === 'admin' ? <AdminView onChange={() => void refresh()} /> : <AccountPage me={me} onChange={refresh} onGone={() => leave()} />}</main>
    </div>
  )
}
