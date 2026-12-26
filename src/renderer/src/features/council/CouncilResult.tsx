import { useState } from 'react'
import {
  answerOf,
  findRole,
  finishedAnswers,
  letterOf,
  MIN_MEMBERS,
  parseReview,
  reviewOf,
  standingOf,
  type CouncilRole,
  type CouncilSession,
  type CouncilStep
} from '@shared/council'
import { modelLabel } from '@shared/providers'
import { Button } from '@/components/Button'
import { Reply } from '@/components/Reply'
import { useCouncil } from '@/stores/council'

const STAGES = [
  { id: 'answers', label: 'Answers' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'critiques', label: 'Critiques' },
  { id: 'final', label: 'Final answer' }
] as const
type Stage = (typeof STAGES)[number]['id']

const nameOf = (role: CouncilRole): string => findRole(role)?.name ?? role

function stepsOf(session: CouncilSession, stage: Stage): (CouncilStep | undefined)[] {
  switch (stage) {
    case 'answers':
      return session.members.map(({ role }) => answerOf(session, role))
    case 'critiques':
      return finishedAnswers(session).map(({ role }) => reviewOf(session, role))
    case 'comparison':
      return [session.steps.comparison]
    case 'final':
      return [session.steps.final]
  }
}

const hasStarted = (session: CouncilSession, stage: Stage): boolean =>
  stepsOf(session, stage).some((step) => step !== undefined)

/** Follows the work until the user picks a stage. */
function latestStage(session: CouncilSession): Stage {
  if (hasStarted(session, 'final')) return 'final'
  return hasStarted(session, 'critiques') ? 'critiques' : 'answers'
}

function Step({ step, running, children }: { step: CouncilStep | undefined; running: boolean; children?: string }): React.JSX.Element {
  const content = children ?? step?.content
  return (
    <>
      {step?.standIn && (
        <p className="mb-2 text-sm text-mute">
          A limit was reached, so {modelLabel(step.standIn)} on your computer stepped in.
        </p>
      )}
      {content && <Reply>{content}</Reply>}
      {!step && <p className="text-mute">{running ? 'Waiting for its turn' : 'Not reached'}</p>}
      {step?.status === 'running' && !content && <p className="animate-pulse text-mute">Thinking</p>}
      {step?.status === 'stopped' && <p className="mt-2 text-sm text-mute">Stopped before it was finished.</p>}
      {step?.error && (
        <p role="alert" className="mt-2 text-amber select-text">
          {step.error}
        </p>
      )}
    </>
  )
}

interface EntryProps {
  title: string
  model: string
  aside?: React.ReactNode
  children: React.ReactNode
}

function Entry({ title, model, aside, children }: EntryProps): React.JSX.Element {
  return (
    <article className="border-b border-line py-5 last:border-0">
      <header className="mb-2 flex items-baseline gap-3">
        <h4 className="shrink-0 font-medium text-cyan">{title}</h4>
        <span className="min-w-0 flex-1 truncate text-sm text-mute">{modelLabel(model)}</span>
        {aside && <span className="shrink-0 text-sm tabular-nums">{aside}</span>}
      </header>
      {children}
    </article>
  )
}

const formatScore = (score: number): string => score.toFixed(1).replace(/\.0$/, '')

function Answers({ session, running }: { session: CouncilSession; running: boolean }): React.JSX.Element {
  return (
    <>
      {session.members.map(({ role, model }, index) => {
        const standing = standingOf(session, index)
        return (
          <Entry
            key={role}
            title={`${letterOf(index)}. ${nameOf(role)}`}
            model={model}
            aside={
              standing && (
                <>
                  {formatScore(standing.score)} out of 10
                  <span className="text-mute">
                    , {standing.votes} {standing.votes === 1 ? 'vote' : 'votes'}
                  </span>
                </>
              )
            }
          >
            <Step step={answerOf(session, role)} running={running} />
          </Entry>
        )
      })}
    </>
  )
}

/** Critiques and the comparison name the answers by letter. */
function Legend({ session }: { session: CouncilSession }): React.JSX.Element {
  return (
    <p className="pt-4 text-sm text-mute">
      {session.members.map(({ role }, index) => `${letterOf(index)} is ${nameOf(role)}`).join(', ')}.
    </p>
  )
}

function Critiques({ session, running }: { session: CouncilSession; running: boolean }): React.JSX.Element {
  return (
    <>
      <Legend session={session} />
      {finishedAnswers(session).map(({ role, model }) => {
        const step = reviewOf(session, role)
        const { text, scores } = parseReview(step?.content ?? '')
        const given = Object.entries(scores).sort(([a], [b]) => a.localeCompare(b))
        return (
          <Entry
            key={role}
            title={`${nameOf(role)}’s critique`}
            model={model}
            aside={given.map(([letter, score]) => `${letter} ${formatScore(score)}`).join(', ')}
          >
            <Step step={step} running={running}>
              {text}
            </Step>
          </Entry>
        )
      })}
    </>
  )
}

function progressOf(session: CouncilSession, stage: Stage): string {
  const steps = stepsOf(session, stage)
  if (steps.length < 2 || !hasStarted(session, stage)) return ''
  return `${steps.filter((step) => step?.status === 'done').length}/${steps.length}`
}

export function CouncilResult({ session, running }: { session: CouncilSession; running: boolean }): React.JSX.Element {
  const [picked, setPicked] = useState<Stage | null>(null)
  const combine = useCouncil((state) => state.combine)
  const stage = picked ?? latestStage(session)
  const { comparison, final } = session.steps
  const canCombine = !running && final?.status !== 'done' && finishedAnswers(session).length >= MIN_MEMBERS

  return (
    <>
      <p className="max-h-32 overflow-y-auto text-lg whitespace-pre-wrap wrap-anywhere select-text">
        {session.question}
      </p>

      <div role="tablist" aria-label="Council stages" className="mt-5 flex gap-6 border-b border-line">
        {STAGES.map(({ id, label }) => {
          const busy = running && stepsOf(session, id).some((step) => step?.status === 'running')
          return (
            <button
              key={id}
              id={`council-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={stage === id}
              aria-controls="council-panel"
              disabled={!hasStarted(session, id)}
              onClick={() => setPicked(id)}
              className="-mb-px border-b-2 border-transparent pb-2.5 text-mute transition-colors hover:text-ink disabled:opacity-40 aria-selected:border-cyan aria-selected:text-ink"
            >
              <span className={busy ? 'animate-pulse' : ''}>{label}</span>
              <span className="ml-1.5 text-sm text-mute tabular-nums">{progressOf(session, id)}</span>
            </button>
          )
        })}
      </div>

      {session.error && (
        <p role="alert" className="pt-4 text-amber select-text">
          {session.error}
        </p>
      )}
      {canCombine && (
        <div className="flex items-center gap-4 pt-4">
          <Button
            primary
            onClick={() => {
              setPicked(null)
              combine()
            }}
          >
            {final ? 'Try the final answer again' : 'Combine the answers now'}
          </Button>
          <p className="text-sm text-mute">Uses what the council already said.</p>
        </div>
      )}

      <div key={stage} id="council-panel" role="tabpanel" aria-labelledby={`council-tab-${stage}`} className="animate-enter">
        {stage === 'answers' && <Answers session={session} running={running} />}
        {stage === 'critiques' && <Critiques session={session} running={running} />}
        {stage === 'comparison' && (
          <>
            <Legend session={session} />
            <Entry title="Side by side" model={session.chair}>
              <Step step={comparison} running={running} />
            </Entry>
          </>
        )}
        {stage === 'final' && (
          <Entry title="JAY’s final answer" model={session.chair}>
            <Step step={final} running={running} />
          </Entry>
        )}
      </div>
    </>
  )
}
