import { useState } from 'react'
import type { InputValue, PickedFile, SkillCard, SkillInput, SkillRun } from '@shared/skills'
import { Button } from '@/components/Button'
import { Reply } from '@/components/Reply'
import { formatBytes } from '@/features/assets/size'
import { useSkills } from '@/stores/skills'

export function MadeFiles({ files }: { files: SkillRun['files'] }): React.JSX.Element | null {
  const [problem, setProblem] = useState<string | null>(null)
  if (files.length === 0) return null
  const save = async (ref: string): Promise<void> => {
    const reply = await window.jay.skills.save(ref)
    setProblem(reply.ok ? null : reply.message)
  }
  return (
    <>
      <ul aria-label="Files" className="mt-3 divide-y divide-line border-y border-line">
        {files.map(({ ref, name, bytes, picture }) => (
          <li key={ref} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            {picture && <img src={picture} alt={name} className="max-h-72 max-w-full rounded-lg bg-white object-contain" />}
            <p className="min-w-0 flex-1 basis-40 wrap-anywhere">
              {name} <span className="text-sm text-mute">{formatBytes(bytes)}</span>
            </p>
            <Button className="py-1.5! text-sm" aria-label={`Save ${name}`} onClick={() => void save(ref)}>Save</Button>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="mt-2 text-sm text-amber">{problem}</p>}
    </>
  )
}

export function RunResult({ run }: { run: SkillRun }): React.JSX.Element {
  return (
    <div className="animate-enter">
      {run.text && <Reply>{run.text}</Reply>}
      <MadeFiles files={run.files} />
      <p className="mt-3 text-sm text-mute">
        {run.sites.length > 0 ? `It contacted ${run.sites.join(', ')}.` : 'It worked without the internet.'}
      </p>
      {run.log.length > 0 && (
        <details className="mt-1 text-sm text-mute">
          <summary className="cursor-pointer hover:text-ink">What it logged</summary>
          <pre className="mt-2 max-h-48 overflow-auto font-mono whitespace-pre-wrap select-text">{run.log.join('\n')}</pre>
        </details>
      )}
    </div>
  )
}

interface FieldProps {
  input: SkillInput
  value: InputValue | undefined
  file: PickedFile | undefined
  onChange: (value: InputValue) => void
  onFile: (file: PickedFile) => void
  onProblem: (problem: string) => void
}

function InputField({ input: { type, label, required, choices, example }, value, file, onChange, onFile, onProblem }: FieldProps): React.JSX.Element {
  if (type === 'yesno') {
    return (
      <label className="flex items-center gap-3">
        <input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} className="size-4 shrink-0 accent-cyan" />
        {label}
      </label>
    )
  }
  const name = <span className="mb-1 block text-sm text-mute">{label}{!required && ', optional'}</span>
  if (type === 'file') {
    const pick = async (): Promise<void> => {
      const reply = await window.jay.skills.pick()
      if (!reply.ok) onProblem(reply.message)
      else if (reply.value) onFile(reply.value)
    }
    return (
      <div>
        {name}
        <div className="flex items-center gap-3">
          <Button onClick={() => void pick()} aria-label={`Choose a file: ${label}`}>Choose a file</Button>
          <span className="min-w-0 truncate">{file ? `${file.name}, ${formatBytes(file.bytes)}` : <span className="text-mute">None yet</span>}</span>
        </div>
      </div>
    )
  }
  const text = value === undefined ? '' : String(value)
  return (
    <label className="block">
      {name}
      {type === 'choice' ? (
        <select value={text} onChange={(event) => onChange(event.target.value)} className="field">
          <option value="">{required ? 'Choose one' : 'None'}</option>
          {choices?.map((choice) => <option key={choice}>{choice}</option>)}
        </select>
      ) : type === 'number' ? (
        <input inputMode="decimal" value={text} placeholder={example} onChange={(event) => onChange(event.target.value)} className="field" />
      ) : (
        <textarea rows={(example?.length ?? 0) > 60 || text.length > 60 ? 4 : 1} value={text} placeholder={example} onChange={(event) => onChange(event.target.value)} className="field resize-y" />
      )}
    </label>
  )
}

interface Props {
  card: SkillCard
  what: { skill: string } | { invention: string }
  values?: Record<string, InputValue>
  label?: string
  /** Gets the result instead of showing it here. */
  onRun?: (run: SkillRun) => void
}

/** The inputs of a skill as a form, and what comes out of it. */
export function RunForm({ card, what, values: first = {}, label = 'Run', onRun }: Props): React.JSX.Element {
  const [values, setValues] = useState<Record<string, InputValue>>(first)
  const [picked, setPicked] = useState<Record<string, PickedFile>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [run, setRun] = useState<SkillRun | null>(null)
  const submit = async (): Promise<void> => {
    setBusy(true)
    setProblem(null)
    const files = Object.fromEntries(Object.entries(picked).map(([name, { ref }]) => [name, ref]))
    try {
      const reply = await useSkills.getState().run({ what, inputs: { ...values, ...files } })
      if (!reply.ok) setProblem(reply.message)
      else if (onRun) onRun(reply.value)
      else setRun(reply.value)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-5">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="max-w-xl space-y-3.5"
      >
        {card.inputs.map((input) => (
          <InputField
            key={input.name}
            input={input}
            value={values[input.name]}
            file={picked[input.name]}
            onChange={(value) => setValues({ ...values, [input.name]: value })}
            onFile={(file) => setPicked({ ...picked, [input.name]: file })}
            onProblem={setProblem}
          />
        ))}
        <Button type="submit" primary disabled={busy}>{busy ? 'Working…' : label}</Button>
      </form>
      {problem && <p role="alert" className="max-w-prose whitespace-pre-line text-amber select-text">{problem}</p>}
      {run && <RunResult run={run} />}
    </div>
  )
}
