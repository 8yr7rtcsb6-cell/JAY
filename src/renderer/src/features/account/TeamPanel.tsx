import { useEffect, useState } from 'react'
import type { WorkReply } from '@shared/engineering'
import type { TeamAction, TeamState } from '@shared/team'
import { TEAM_NAME_MAX, TEAM_SEATS } from '@shared/plans'
import { Button, ConfirmButton } from '@/components/Button'

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' })

interface Props {
  ask: (action: TeamAction) => Promise<WorkReply<TeamState>>
  /** Their plan may be another one now. */
  onChange: () => unknown
  /** They pay for a plan of their own. */
  isPaying: boolean
}

/** One line of text with a button, for a name or a code. */
function Line({ label, hint, button, max, start = '', waits, onSend }: { label: string; hint?: string; button: string; max: number; start?: string; waits: boolean; onSend: (text: string) => void }): React.JSX.Element {
  const [text, setText] = useState(start)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSend(text.trim())
      }}
      className="space-y-3"
    >
      <label className="block">
        {label}
        <input value={text} maxLength={max} spellCheck={false} autoComplete="off" onChange={(event) => setText(event.target.value)} className="field mt-1.5" />
        {hint && <span className="mt-1.5 block text-sm text-mute">{hint}</span>}
      </label>
      <Button type="submit" disabled={waits || text.trim() === '' || text.trim() === start}>
        {button}
      </Button>
    </form>
  )
}

/** The code for one person, shown once. */
function Invitation({ code, onDone }: { code: string; onDone: () => void }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div role="status" className="space-y-3 rounded-xl border border-cyan/40 bg-cyan/10 p-4">
      <p className="font-medium">Send this code to one person</p>
      <p aria-label="Code for the team" className="font-mono break-words text-cyan select-text">{code}</p>
      <p className="text-mute">They enter it in JAY under Settings, Online account and plans. It works once, for seven days. JAY can’t show it again.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the code'}</Button>
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  )
}

/** The people who share one Enterprise plan, for its owner and for whoever is in it. */
export function TeamPanel({ ask, onChange, isPaying }: Props): React.JSX.Element {
  const [state, setState] = useState<TeamState | null>(null)
  const [notice, setNotice] = useState('')
  const [waits, setWaits] = useState(false)
  const run = async (action: TeamAction): Promise<void> => {
    setWaits(true)
    const reply = await ask(action)
    setWaits(false)
    setNotice(reply.ok ? '' : reply.message)
    if (!reply.ok) return
    setState(reply.value)
    if (action.action !== 'look') await onChange()
  }
  // Asked once per visit. `ask` is a new function on every drawing.
  useEffect(() => void run({ action: 'look' }), [])

  const content = (): React.ReactNode => {
    if (!state) return notice ? <Button onClick={() => void run({ action: 'look' })}>Try again</Button> : <p className="text-mute">Loading…</p>
    const { team, mayMake, code } = state
    if (!team) {
      return (
        <>
          {mayMake ? (
            <Line label="Name of your team" button="Make a team" max={TEAM_NAME_MAX} waits={waits} hint={`You and up to ${TEAM_SEATS - 1} others share your Enterprise plan. Whoever joins sees this name and your email address.`} onSend={(name) => void run({ action: 'make', name })} />
          ) : (
            <p className="text-mute">With JAY Enterprise you can make a team, so that {TEAM_SEATS} people share the plan.</p>
          )}
          <Line
            label="Code from a team"
            button="Join the team"
            max={100}
            waits={waits}
            hint={`Did someone invite you? The team’s owner then sees your email address, but never your work.${isPaying ? ' You go on paying for your own plan until you cancel it.' : ''}`}
            onSend={(given) => void run({ action: 'join', code: given })}
          />
        </>
      )
    }
    if (!team.isOwner) {
      return (
        <>
          <p>
            You are in <span className="font-medium">{team.name}</span>, the team of <span className="break-all select-text">{team.owner || 'someone with a hidden email'}</span>.
          </p>
          <p className={team.isOpen ? 'text-mute' : 'text-amber'}>
            {team.isOpen ? 'You have JAY Enterprise through it, for as long as its owner has the plan and you are in the team. Your work stays yours.' : 'Its owner has no Enterprise plan at the moment, so it gives you none either. You stay in the team, and your work stays yours.'}
          </p>
          <ConfirmButton label="Leave" target={team.name} onConfirm={() => void run({ action: 'leave' })} />
        </>
      )
    }
    const { members, invites, seats } = team
    const free = seats - 1 - members.length - invites.length
    return (
      <>
        {!team.isOpen && <p role="status" className="text-amber">You have no Enterprise plan at the moment, so your team has none either. Everyone stays in it, and it opens again with the plan.</p>}
        {code && <Invitation key={code} code={code} onDone={() => setState({ ...state, code: null })} />}
        <ul aria-label={`People in ${team.name}`} className="divide-y divide-line border-y border-line">
          <li className="py-2">
            <span className="break-all">{team.owner || 'You'}</span> <span className="text-cyan">You</span>
          </li>
          {members.map(({ id, email, joinedAt }) => (
            <li key={id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="break-all select-text">{email || 'Hidden email'}</span>
                <span className="block text-sm text-mute">Since {day.format(joinedAt)}</span>
              </span>
              <ConfirmButton label="Remove" target={email || 'this person'} onConfirm={() => void run({ action: 'remove', id })} />
            </li>
          ))}
          {invites.map(({ id, until }, index) => (
            <li key={id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 text-mute">
                A code nobody has used yet
                <span className="block text-sm">Works until {day.format(until)}</span>
              </span>
              <ConfirmButton label="Withdraw" target={`code ${index + 1}`} onConfirm={() => void run({ action: 'uninvite', id })} />
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <Button primary disabled={waits || free <= 0 || !team.isOpen} onClick={() => void run({ action: 'invite' })}>
            Invite someone
          </Button>
          <span className="text-mute">{free > 0 ? `${free} of ${seats} places free` : `All ${seats} places are taken`}</span>
        </div>
        <p className="text-sm text-mute">You see who is in your team, and nothing of what they do or make.</p>
        <Line key={team.name} label="Name of the team" button="Rename" max={TEAM_NAME_MAX} start={team.name} waits={waits} onSend={(name) => void run({ action: 'rename', name })} />
        <ConfirmButton label="End the team" target={team.name} onConfirm={() => void run({ action: 'end' })} />
      </>
    )
  }
  return (
    <div className="space-y-4">
      {notice && <p role="alert" className="text-amber">{notice}</p>}
      {content()}
    </div>
  )
}
