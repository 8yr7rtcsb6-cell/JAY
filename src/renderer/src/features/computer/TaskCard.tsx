import { useState } from 'react'
import { parseCloudModel } from '@shared/providers'
import type { FoundFile, StepName, Task } from '@shared/computer'
import { Button } from '@/components/Button'
import { ModelOptions } from '@/components/ModelOptions'
import { formatBytes } from '@/features/assets/size'
import { formatWhen } from '@/lib/time'
import { destinationOf, viewerFor } from '@/lib/viewer'
import { useChat } from '@/stores/chat'
import { useComputer } from '@/stores/computer'
import { ableTo, usePictures } from '@/stores/pictures'
import { useSystem } from '@/stores/system'

/** The button names the action, so nobody says yes to a riddle. */
const VERB: Record<StepName, string> = {
  open_app: 'Open', find_files: 'Find', open_file: 'Open', show_file: 'Show', read_file: 'Read', open_website: 'Open', search_web: 'Search',
  create_folder: 'Create', rename_file: 'Rename', move_file: 'Move', set_reminder: 'Set reminder'
}
const LINK = 'rounded-lg px-2.5 py-1 text-sm text-mute transition hover:bg-raised hover:text-ink'

function Found({ task }: { task: Task }): React.JSX.Element {
  const [problem, setProblem] = useState<string | null>(null)
  const act = async (file: FoundFile, action: 'open' | 'show'): Promise<void> => setProblem(await useComputer.getState().act(file.ref, action))
  const ask = ({ ref, name }: FoundFile): void => {
    usePictures.getState().addDocuments([{ ref, name }])
    if (task.state !== 'failed') return
    // JAY asked which file was meant, so the question goes on from here.
    const { messages, setDraft } = useChat.getState()
    const question = messages[messages.findIndex(({ id }) => id === task.id) - 1]
    if (question?.role === 'user') setDraft(question.content)
  }
  return (
    <>
      <ul aria-label="Files" className="mt-3 max-h-80 divide-y divide-line overflow-y-auto border-y border-line">
        {task.found.map((file) => (
          <li key={file.ref} className="flex flex-wrap items-center gap-x-3 py-2">
            <div className="min-w-0 flex-1 basis-56">
              <p className="wrap-anywhere">{file.name}</p>
              <p className="truncate text-sm text-mute" title={file.place}>
                {file.place}, {formatWhen(file.changed)}, {formatBytes(file.bytes)}
              </p>
            </div>
            <div className="-ml-2.5 flex">
              <button type="button" aria-label={`Open ${file.name}`} onClick={() => void act(file, 'open')} className={LINK}>Open</button>
              {file.readable && <button type="button" aria-label={`Ask about ${file.name}`} onClick={() => ask(file)} className={LINK}>Ask about it</button>}
              <button type="button" aria-label={`Show ${file.name} in its folder`} onClick={() => void act(file, 'show')} className={LINK}>Show in folder</button>
            </div>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="mt-2 text-sm text-amber">{problem}</p>}
    </>
  )
}

/** A question from JAY before it does something. The buttons are the only way to say yes. */
function Offer({ task }: { task: Task }): React.JSX.Element {
  const settings = useSystem((state) => state.settings)
  const provider = useSystem((state) => state.provider)
  const [chosen, setChosen] = useState('')
  const [busy, setBusy] = useState(false)
  const { answerTask, readFor } = useChat.getState()
  const { read, steps } = task
  const viewer = read ? viewerFor(chosen, settings, provider, ableTo(provider, false)) : ''
  const destination = viewer ? destinationOf(viewer, settings) : null
  const answer = async (yes: boolean): Promise<void> => {
    if (read && yes) return readFor(task.id, { ref: read.ref, name: read.name }, viewer)
    setBusy(true)
    await answerTask(task.id, yes).finally(() => setBusy(false))
  }
  const [first] = steps
  const verb = steps.length === 1 && first ? VERB[first.do] : 'Do it'
  return (
    <div role="group" aria-label={task.text} className="mt-3 rounded-xl border border-line bg-hull px-4 py-3">
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={index} className="wrap-anywhere">
            {step.line}
            {step.detail && <span className="block text-sm text-mute">{step.detail}</span>}
          </li>
        ))}
      </ol>
      {read && (
        <div className="mt-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="shrink-0 text-mute">Who may read</span>
            <select value={viewer} onChange={(event) => setChosen(event.target.value)} className="field min-w-0 py-1!">
              {!viewer && <option value="">Choose a model</option>}
              <ModelOptions />
            </select>
          </label>
          <p className={`mt-1.5 ${destination ? 'text-ink' : 'text-mute'}`}>
            {!viewer ? 'JAY sends nothing until you choose.' : destination ? `This sends its text to ${destination}. The permission counts once.` : 'Its text stays on this computer.'}
          </p>
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Button primary className="py-1.5! text-sm" disabled={busy || (read !== null && !viewer)} onClick={() => void answer(true)}>
          {read && destination ? `Send to ${parseCloudModel(viewer)?.provider.company ?? destination}` : verb}
        </Button>
        <Button className="py-1.5! text-sm" disabled={busy} onClick={() => void answer(false)}>
          No
        </Button>
      </div>
    </div>
  )
}

/** Below a reply about the computer. After a restart only the words are left. */
export function TaskCard({ id }: { id: string }): React.JSX.Element | null {
  const task = useComputer((state) => state.tasks.find((entry) => entry.id === id))
  if (!task) return null
  return (
    <>
      {task.found.length > 0 && <Found task={task} />}
      {task.state === 'open' && <Offer task={task} />}
    </>
  )
}
