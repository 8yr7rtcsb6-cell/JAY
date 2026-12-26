import { useState } from 'react'
import { versionOf, type PackageUpdate, type Skill, type SkillVersion } from '@shared/skills'
import { Button, ConfirmButton } from '@/components/Button'
import { formatWhen } from '@/lib/time'
import { useChat } from '@/stores/chat'
import { isAtWork, useSkills } from '@/stores/skills'
import { useUi } from '@/stores/ui'
import { CodeView } from './CodeView'
import { PackageList, Permissions, TestList } from './Details'
import { RunForm } from './RunForm'
import { SubTabs } from '@/components/SubTabs'

function OnSwitch({ skill, title }: { skill: Skill; title: string }): React.JSX.Element {
  return (
    <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-mute has-checked:text-ink">
      <input type="checkbox" role="switch" aria-label={`${title}, on`} checked={skill.on} onChange={(event) => void useSkills.getState().change({ type: 'on', id: skill.id, on: event.target.checked })} className="size-4 accent-cyan" />
      {skill.on ? 'On' : 'Off'}
    </label>
  )
}

function Packages({ skill, version }: { skill: Skill; version: SkillVersion }): React.JSX.Element {
  const [updates, setUpdates] = useState<PackageUpdate[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const look = async (): Promise<void> => {
    setBusy(true)
    const reply = await window.jay.skills.updates(skill.id).finally(() => setBusy(false))
    setProblem(reply.ok ? null : reply.message)
    if (reply.ok) setUpdates(reply.value)
  }
  return (
    <div className="space-y-5">
      <PackageList lock={version.lock} />
      {version.lock.length > 0 && (
        <div className="space-y-3">
          {updates && (
            <p role="status">{updates.length === 0 ? 'Everything is up to date.' : `Newer: ${updates.map(({ name, from, to }) => `${name} ${from} → ${to}`).join(', ')}.`}</p>
          )}
          {problem && <p role="alert" className="text-amber">{problem}</p>}
          {updates && updates.length > 0 ? (
            <Button primary onClick={() => void useSkills.getState().update(skill.id)}>Test with the newer ones</Button>
          ) : (
            <Button disabled={busy} onClick={() => void look()}>{busy ? 'Looking…' : 'Look for updates'}</Button>
          )}
          <p className="max-w-prose text-sm text-mute">
            They live inside this skill only. JAY checked each against npm’s fingerprint and its list of known weaknesses, and ran none of their install scripts. An update becomes a new version once it passes the tests and you
            install it.
          </p>
        </div>
      )}
    </div>
  )
}

function Versions({ skill }: { skill: Skill }): React.JSX.Element {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <ul className="divide-y divide-line border-y border-line">
      {skill.versions.map((version, index) => {
        const { n, at, note, by, card, source, tests } = version
        const before = skill.versions[index + 1]
        return (
          <li key={n} className="py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-64">
                <p>
                  Version {n}
                  {n === skill.current && <span className="ml-2 text-sm text-cyan">In use</span>}
                </p>
                <p className="text-sm wrap-anywhere text-mute">{note}</p>
                <p className="text-sm text-mute">{formatWhen(at)}, written by {by === 'You' ? 'you' : by}</p>
              </div>
              <button type="button" aria-expanded={open === n} onClick={() => setOpen(open === n ? null : n)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink">
                {open === n ? 'Hide code' : 'Show code'}
              </button>
              {n !== skill.current && (
                <Button className="py-1.5! text-sm" aria-label={`Use version ${n}`} onClick={() => void useSkills.getState().change({ type: 'version', id: skill.id, n })}>
                  {n < skill.current ? 'Go back to this' : 'Use this'}
                </Button>
              )}
            </div>
            {open === n && (
              <div className="mt-3">
                <CodeView card={card} source={source} tests={tests} from={{ skill: skill.id }} before={before} busy />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const TABS = [{ id: 'use', label: 'Use' }, { id: 'code', label: 'Code' }, { id: 'packages', label: 'Packages' }, { id: 'tests', label: 'Tests' }, { id: 'versions', label: 'Versions' }] as const

function Detail({ skill, version }: { skill: Skill; version: SkillVersion }): React.JSX.Element {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('use')
  const cameFrom = useSkills((state) => state.cameFrom)
  const canAsk = useChat((state) => state.activeId === null && state.messages.some(({ id }) => id === cameFrom))
  const { card } = version
  const { show, start, change } = useSkills.getState()
  return (
    <div className="@container">
      <button type="button" onClick={() => show({ open: null })} className="mb-4 text-sm text-mute transition hover:text-cyan">← All skills</button>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="font-wide text-xl font-semibold">{card.title}</h3>
          <p className="mt-1 max-w-prose text-mute">{card.about}</p>
          <p className="mt-1 text-sm text-mute">
            Version {version.n}, used {skill.uses === 1 ? 'once' : `${skill.uses} times`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <OnSwitch skill={skill} title={card.title} />
          <Button className="ml-2" onClick={() => start('', { skill: skill.id })}>Improve</Button>
          <ConfirmButton label="Remove" target={card.title} onConfirm={() => void change({ type: 'remove', id: skill.id })} />
        </div>
      </div>
      {cameFrom && canAsk && skill.on && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-hull px-4 py-3">
          <p className="min-w-0 flex-1 basis-56">JAY can answer your question now.</p>
          <Button
            primary
            onClick={() => {
              useSkills.setState({ cameFrom: null })
              useUi.getState().go('dashboard')
              useChat.getState().again(cameFrom, false)
            }}
          >
            Ask it again
          </Button>
        </div>
      )}
      <div className="mt-5 mb-5"><SubTabs label={card.title} tabs={TABS} value={tab} onChange={setTab} /></div>
      {tab === 'use' && (
        <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
          {skill.on ? <RunForm key={version.n} card={card} what={{ skill: skill.id }} /> : <p className="text-mute">{version.approved ? 'It is switched off, so nothing can start it.' : 'It came from a backup. Switch it on to approve it again.'}</p>}
          <div className="space-y-6">
            <section>
              <h4 className="mb-2 font-medium">In the chat</h4>
              <p className="text-mute"><code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[0.87em] text-ink">/{card.command}</code>, or in your own words:</p>
              <ul className="mt-2 space-y-1 text-mute">
                {card.examples.map((example) => <li key={example}>“{example}”</li>)}
              </ul>
            </section>
            <section>
              <h4 className="mb-2 font-medium">What it may do</h4>
              <Permissions card={card} />
            </section>
          </div>
        </div>
      )}
      {tab === 'code' && <CodeView key={version.n} card={card} source={version.source} tests={version.tests} from={{ skill: skill.id }} before={skill.versions.find(({ n }) => n < version.n)} busy={false} />}
      {tab === 'packages' && <Packages key={version.n} skill={skill} version={version} />}
      {tab === 'tests' && <TestList results={version.results} />}
      {tab === 'versions' && <Versions skill={skill} />}
    </div>
  )
}

export function Library(): React.JSX.Element {
  const skills = useSkills((state) => state.skills)
  const open = useSkills((state) => state.open)
  const problem = useSkills((state) => state.problem)
  const busy = useSkills((state) => isAtWork(state.inventions))
  const skill = skills.find(({ id }) => id === open)
  const version = skill && versionOf(skill)
  return (
    <>
      {problem && <p role="alert" className="mb-4 text-amber">{problem}</p>}
      {skill && version ? (
        <Detail key={skill.id} skill={skill} version={version} />
      ) : skills.length === 0 ? (
        <div className="max-w-prose space-y-4">
          <p className="text-mute">JAY hasn’t learned anything new yet. {busy ? 'It is working on the first skill.' : 'Tell it what you miss, and it builds a skill for that, tests it and asks you before it installs it.'}</p>
          <Button primary onClick={() => useSkills.getState().show({ tab: 'invent' })}>{busy ? 'Show progress' : 'Invent a skill'}</Button>
        </div>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {skills.map((entry) => {
            const card = versionOf(entry)?.card
            return card ? (
              <li key={entry.id} className="flex items-center gap-5">
                <button type="button" onClick={() => useSkills.getState().show({ open: entry.id })} className="group min-w-0 flex-1 py-3 text-left">
                  <span className={`transition group-hover:text-cyan ${entry.on ? '' : 'text-mute'}`}>{card.title}</span> <span className="ml-1 font-mono text-sm text-mute">/{card.command}</span>
                  <span className="block truncate text-sm text-mute">{card.about}</span>
                </button>
                <OnSwitch skill={entry} title={card.title} />
              </li>
            ) : null
          })}
        </ul>
      )}
    </>
  )
}
