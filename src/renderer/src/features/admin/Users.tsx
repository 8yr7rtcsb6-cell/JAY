import { useCallback, useEffect, useRef, useState } from 'react'
import { ADMIN_ROLES, NOTE_MAX, USER_FILTERS, USERS_PAGE, type AdminAction, type AdminOverview, type AdminRole, type AdminUser, type UserFilter, type UserPage } from '@shared/admin'
import { PLAN_IDS, PLAN_NAMES, PLAN_SHORT, priceText, PRICES, type PlanId } from '@shared/plans'
import { Button } from '@/components/Button'
import { adminApi } from '@/lib/adminApi'
import { Confirm } from '../security/Confirm'
import { act } from './AdminView'

const SEARCH_WAIT_MS = 300
const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' })
const FILTERS = Object.entries(USER_FILTERS) as [UserFilter, string][]

type Given = Exclude<PlanId, 'community'>
const GIVEN = PLAN_IDS.filter((id): id is Given => id !== 'community')

type Kind = 'grant' | 'revoke' | 'reset' | 'suspend' | 'restore' | 'admin' | 'user' | 'sign-out' | 'delete'
const WORDS: Record<Kind, { button: string; title: (name: string) => string; detail: string; yes: string }> = {
  grant: { button: 'Give a plan', title: (name) => `Give ${name} a plan for free?`, detail: 'They have it without paying, also while JAY costs money. It takes the place of an earlier gift.', yes: 'Give it' },
  revoke: { button: 'Set to Community', title: (name) => `Set ${name} to Community?`, detail: 'They have Community from now on and can’t pick or buy another plan themselves. Their work stays, and they can still open, export and delete it.', yes: 'Set to Community' },
  reset: { button: 'Usual rules', title: (name) => `Let the usual rules decide for ${name}?`, detail: 'What you decided about their plan is gone. Their own choice counts again, as for everyone else.', yes: 'Use the usual rules' },
  suspend: { button: 'Suspend', title: (name) => `Suspend ${name}?`, detail: 'They have Community and can’t add to their cloud copy. They can still read, export and delete what is theirs. If they pay for a plan, that goes on until you end it in Stripe. You can end this at any time.', yes: 'Suspend' },
  restore: { button: 'End suspension', title: (name) => `End the suspension of ${name}?`, detail: 'Everything works for them as it did before.', yes: 'End it' },
  admin: { button: 'Make administrator', title: (name) => `Make ${name} an administrator?`, detail: 'They can see all accounts and this activity log, give and take away plans, suspend accounts and change JAY’s settings. They can’t make others administrators or change you.', yes: 'Make administrator' },
  user: { button: 'Remove as administrator', title: (name) => `Take the administrator role away from ${name}?`, detail: 'They keep their account and lose this page at once.', yes: 'Take it away' },
  'sign-out': { button: 'Sign out everywhere', title: (name) => `Sign ${name} out on all devices?`, detail: 'They have to enter their password again. Good when a device was lost.', yes: 'Sign them out' },
  delete: { button: 'Delete account', title: (name) => `Delete the account of ${name} for good?`, detail: 'Their online account and everything in their cloud copy is gone, and nobody can bring it back. What is on their own computers stays there.', yes: 'Delete for good' }
}

/** What an administrator may do with this account. The database checks it again. */
function choicesFor({ role, access, suspended, sessions }: AdminUser, myRole: AdminRole): Kind[] {
  if (role === 'owner' || (role && myRole !== 'owner')) return []
  const rights: Kind[] = myRole !== 'owner' ? [] : role ? ['user'] : suspended ? [] : ['admin']
  return ['grant', ...(access === 'revoked' ? [] : ['revoke' as const]), ...(access ? ['reset' as const] : []), ...(role ? [] : [suspended ? ('restore' as const) : ('suspend' as const)]), ...rights, ...(sessions > 0 ? ['sign-out' as const] : []), ...(role ? [] : ['delete' as const])]
}

const paidText = ({ plan, billing, paidUntil, state }: NonNullable<AdminUser['paid']>): string =>
  `Pays ${priceText(PRICES[plan][billing])} a ${billing === 'annual' ? 'year' : 'month'} for ${PLAN_SHORT[plan]}, ${{ active: 'next on', ending: 'cancelled, ends on', unpaid: 'payment failed, ends on' }[state]} ${day.format(paidUntil)}`

const teamText = ({ name, isOwner }: NonNullable<AdminUser['team']>): string => `${isOwner ? 'Has the team' : 'In the team'} “${name}”`

const planText = ({ role, access, given, until, picked, suspended }: AdminUser): string =>
  suspended
    ? 'Suspended, has Community'
    : role === 'owner'
      ? 'Everything, as the owner'
      : access === 'granted'
        ? until !== null && until <= Date.now()
          ? `${PLAN_SHORT[given ?? 'professional']} ended ${day.format(until)}`
          : `${PLAN_SHORT[given ?? 'professional']} for free, ${until === null ? 'no end' : `until ${day.format(until)}`}`
        : access === 'revoked'
          ? 'Set to Community'
          : picked
            ? `Picked ${PLAN_NAMES[picked]}`
            : 'No plan picked yet'

function Row({ user, myRole, onPick }: { user: AdminUser; myRole: AdminRole; onPick: (kind: Kind) => void }): React.JSX.Element {
  const { email, role, note, createdAt, lastSignIn, confirmed, access, suspended, plan, sessions, paid, team } = user
  const name = email || 'Hidden email'
  return (
    <li className="py-3">
      <p className="break-all select-text">
        {name} {role && <span className="text-cyan">{ADMIN_ROLES[role]}</span>} <span className="text-sm text-mute">{PLAN_NAMES[plan]}</span>
      </p>
      <p className={`text-sm ${suspended || access === 'revoked' ? 'text-amber' : 'text-mute'}`}>
        {paid && !suspended && access !== 'granted' ? paidText(paid) : [planText(user), paid && paidText(paid)].filter((part) => part).join('. ')}
        {team && `. ${teamText(team)}`}
        {note && `. ${note}`}
      </p>
      <p className="text-sm text-mute">
        Since {day.format(createdAt)}, {lastSignIn ? `last signed in ${day.format(lastSignIn)}` : 'never signed in'}, email {confirmed ? 'confirmed' : 'not confirmed'}.{' '}
        {sessions === 0 ? 'Signed in nowhere' : `Signed in on ${sessions} ${sessions === 1 ? 'device' : 'devices'}`}
      </p>
      <div className="mt-1 -ml-3 flex flex-wrap">
        {choicesFor(user, myRole).map((kind) => (
          <button key={kind} type="button" aria-label={`${WORDS[kind].button}: ${name}`} onClick={() => onPick(kind)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink">
            {WORDS[kind].button}
          </button>
        ))}
      </div>
    </li>
  )
}

/** The end of that day here, or null for never. */
const endOf = (date: string): number | null => (date === '' ? null : new Date(`${date}T23:59:59`).getTime())
const tomorrow = (): string => {
  const date = new Date(Date.now() + 86_400_000)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function Users({ myRole, onChange }: { myRole: AdminRole; onChange: (overview: AdminOverview) => void }): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<UserFilter>('all')
  const [page, setPage] = useState<UserPage | null>(null)
  const [notice, setNotice] = useState('')
  const [chosen, setChosen] = useState<{ user: AdminUser; kind: Kind } | null>(null)
  const [given, setGiven] = useState<Given>('enterprise')
  const [until, setUntil] = useState('')
  const [note, setNote] = useState('')
  const asked = useRef(0)

  const load = useCallback(async (offset: number): Promise<void> => {
    const mine = ++asked.current
    const reply = await adminApi().users({ search, filter, offset })
    // A later question was quicker.
    if (mine !== asked.current) return
    setNotice(reply.ok ? '' : reply.message)
    if (reply.ok) setPage((before) => ({ total: reply.value.total, users: offset > 0 && before ? [...before.users, ...reply.value.users] : reply.value.users }))
  }, [search, filter])
  useEffect(() => {
    const timer = setTimeout(() => void load(0), SEARCH_WAIT_MS)
    return () => clearTimeout(timer)
  }, [load])

  const actionFor = ({ user: { id }, kind }: { user: AdminUser; kind: Kind }): AdminAction =>
    kind === 'grant' ? { type: 'grant', id, plan: given, until: endOf(until), note } : kind === 'revoke' ? { type: 'revoke', id, note } : kind === 'admin' || kind === 'user' ? { type: 'role', id, role: kind } : { type: kind, id }
  const words = chosen && WORDS[chosen.kind]
  const name = chosen?.user.email || 'this account'

  return (
    <>
      {chosen && words && (
        <Confirm
          key={`${chosen.user.id} ${chosen.kind}`}
          pending={{ title: words.title(name), detail: words.detail, yes: words.yes, run: (password) => act(actionFor(chosen), password) }}
          label="The password of your online account"
          onCancel={() => setChosen(null)}
          onDone={(overview) => {
            setChosen(null)
            onChange(overview)
            void load(0)
          }}
        >
          {(chosen.kind === 'grant' || chosen.kind === 'revoke') && (
            <div className="flex flex-wrap gap-3">
              {chosen.kind === 'grant' && (
                <label>
                  Plan
                  <select value={given} onChange={(event) => setGiven(GIVEN.find((id) => id === event.target.value) ?? 'enterprise')} className="field mt-1.5">
                    {GIVEN.map((id) => (
                      <option key={id} value={id}>
                        {PLAN_NAMES[id]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {chosen.kind === 'grant' && (
                <label>
                  Last day, empty for no end
                  <input type="date" min={tomorrow()} value={until} onChange={(event) => setUntil(event.target.value)} className="field mt-1.5" />
                </label>
              )}
              <label className="min-w-52 flex-1">
                Note, only for administrators
                <input value={note} maxLength={NOTE_MAX} onChange={(event) => setNote(event.target.value)} className="field mt-1.5" />
              </label>
            </div>
          )}
        </Confirm>
      )}
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <label className="min-w-52 flex-1">
          Search by email
          <input type="search" value={search} maxLength={254} onChange={(event) => setSearch(event.target.value)} className="field mt-1.5" />
        </label>
        <label>
          Show
          <select value={filter} onChange={(event) => setFilter(FILTERS.find(([id]) => id === event.target.value)?.[0] ?? 'all')} className="field mt-1.5">
            {FILTERS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {notice && <p role="alert" className="mb-4 text-amber">{notice}</p>}
      {page && page.users.length === 0 && <p className="text-mute">Nobody matches this.</p>}
      {page && page.users.length > 0 && (
        <ul aria-label="Users" className="divide-y divide-line border-y border-line">
          {page.users.map((user) => (
            <Row
              key={user.id}
              user={user}
              myRole={myRole}
              onPick={(kind) => {
                setGiven(user.given && user.given !== 'community' ? user.given : 'enterprise')
                setUntil('')
                setNote('')
                setChosen({ user, kind })
              }}
            />
          ))}
        </ul>
      )}
      {page && page.users.length < page.total && (
        <Button className="mt-4" onClick={() => void load(page.users.length)}>
          Show {Math.min(USERS_PAGE, page.total - page.users.length)} more of {page.total}
        </Button>
      )}
      <p className="mt-6 text-sm text-mute">You see accounts, never anyone’s work or API keys.</p>
    </>
  )
}
