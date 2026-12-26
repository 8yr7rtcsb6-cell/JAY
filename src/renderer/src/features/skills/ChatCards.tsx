import { useState } from 'react'
import { asksForSkill } from '@shared/skillWords'
import { versionOf, type Gap, type SkillOffer, type SkillRun } from '@shared/skills'
import { Button } from '@/components/Button'
import { useChat } from '@/stores/chat'
import { useSkills } from '@/stores/skills'
import { MadeFiles, RunForm } from './RunForm'

const CARD = 'mt-3 animate-enter rounded-xl border border-line bg-hull px-4 py-3.5'
const wishFor = (question: string): string => asksForSkill(question) ?? question

function OfferCard({ id, offer: { skill: skillId, title, values, problem, failed } }: { id: string; offer: SkillOffer }): React.JSX.Element | null {
  const skill = useSkills((state) => state.skills.find((entry) => entry.id === skillId))
  const [changing, setChanging] = useState(!failed)
  const card = skill?.on ? versionOf(skill)?.card : undefined
  if (!card) return null
  const finish = (run: SkillRun): void => {
    useChat.getState().say(id, run.text || 'Done.')
    useSkills.getState().keep(id, { type: 'made', run })
  }
  return (
    <div role="group" aria-label={title} className={CARD}>
      {problem && <p className="mb-3 whitespace-pre-line text-amber select-text">{problem}</p>}
      {changing ? (
        <RunForm card={card} what={{ skill: skillId }} values={values} onRun={finish} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button primary className="py-1.5! text-sm" onClick={() => setChanging(true)}>Change what I gave it</Button>
          <Button className="py-1.5! text-sm" onClick={() => useSkills.getState().start(`It failed with this error. Find out why and repair it: ${problem.slice(0, 600)}`, { skill: skillId, cameFrom: id })}>Let JAY repair it</Button>
        </div>
      )}
    </div>
  )
}

function GapCard({ id, gap }: { id: string; gap: Gap }): React.JSX.Element {
  return (
    <div role="group" aria-label="Invent a skill for this?" className={`${CARD} flex flex-wrap items-center gap-2`}>
      <p className="min-w-0 flex-1 basis-60">JAY can try to build a skill for it. You see the code and decide before anything is installed.</p>
      <Button primary className="py-1.5! text-sm" onClick={() => useSkills.getState().start(wishFor(gap.request), { cameFrom: id })}>Invent this skill</Button>
      <Button className="py-1.5! text-sm" onClick={() => useChat.getState().again(id, true)}>Just answer</Button>
    </div>
  )
}

/** What a skill made, or what JAY needs before it can. */
export function SkillCard({ id }: { id: string }): React.JSX.Element | null {
  const card = useSkills((state) => state.cards.find((entry) => entry.id === id)?.card)
  if (!card) return null
  if (card.type === 'made') return <MadeFiles files={card.run.files} />
  return card.type === 'offer' ? <OfferCard id={id} offer={card.offer} /> : <GapCard id={id} gap={card.gap} />
}

/** For a reply in which the model itself says that it can't do something. */
export function GapHint({ id }: { id: string }): React.JSX.Element | null {
  const question = useChat(({ messages }) => messages[messages.findIndex((message) => message.id === id) - 1])
  if (question?.role !== 'user') return null
  return (
    <p className="mt-2 text-sm text-mute">
      JAY may be able to learn this.{' '}
      <button type="button" onClick={() => useSkills.getState().start(wishFor(question.content.slice(0, 2000)), { cameFrom: id })} className="text-cyan underline-offset-3 hover:underline">
        Invent a skill
      </button>
    </p>
  )
}
