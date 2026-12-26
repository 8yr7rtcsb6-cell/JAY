import { useMemo, useState } from 'react'
import { SKILL_LIMITS, type SkillCard } from '@shared/skills'
import { Button } from '@/components/Button'
import { diffLines } from '@/lib/diff'
import { highlight, type Piece } from '@/lib/highlight'
import { useSkills } from '@/stores/skills'
import { SubTabs } from '@/components/SubTabs'

const COLOUR: Record<Piece['kind'], string> = { plain: '', comment: 'text-mute italic', text: 'text-cyan', word: 'text-bright font-medium', number: 'text-cyan/75' }
const FRAME = 'max-h-[32rem] overflow-auto rounded-xl border border-line bg-hull font-mono text-[0.85rem] leading-relaxed'

export function Code({ code, label }: { code: string; label: string }): React.JSX.Element {
  const lines = useMemo(() => highlight(code.trimEnd()), [code])
  return (
    <div tabIndex={0} role="region" aria-label={label} className={FRAME}>
      <pre className="grid w-max min-w-full grid-cols-[auto_1fr] py-3 select-text">
        {lines.map((line, index) => (
          <code key={index} className="contents">
            <span aria-hidden className="pr-4 pl-4 text-right text-mute/60 select-none">{index + 1}</span>
            <span className="pr-4 whitespace-pre">
              {line.map(({ kind, text }, piece) => (kind === 'plain' ? text : <span key={piece} className={COLOUR[kind]}>{text}</span>))}
              {'\n'}
            </span>
          </code>
        ))}
      </pre>
    </div>
  )
}

export function Changes({ before, after }: { before: string; after: string }): React.JSX.Element {
  const lines = useMemo(() => diffLines(before, after), [before, after])
  if (lines.every(({ kind }) => kind === 'same')) return <p className="text-mute">Nothing changed here.</p>
  return (
    <div tabIndex={0} role="region" aria-label="Changes" className={FRAME}>
      <pre className="w-max min-w-full py-3 select-text">
        {lines.map(({ kind, text }, index) => (
          <code key={index} className={`block px-4 ${kind === 'added' ? 'bg-cyan/12 text-ink' : kind === 'removed' ? 'text-mute line-through decoration-mute/50' : 'text-ink/75'}`}>
            <span aria-hidden className="mr-3 inline-block w-3 no-underline">{kind === 'added' ? '+' : kind === 'removed' ? '−' : ' '}</span>
            {kind !== 'same' && <span className="sr-only">{kind}: </span>}
            {text || ' '}
          </code>
        ))}
      </pre>
    </div>
  )
}

interface Files {
  card: SkillCard
  source: string
  tests: string
}
interface Props extends Files {
  from: { skill: string } | { invention: string }
  /** The version it is compared with. */
  before?: { source: string; tests: string } | undefined
  busy: boolean
}

const toList = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean)

/** Changing code by hand. It goes through the same tests, in the same sandbox, as code from a model. */
function Editor({ card, source, tests, from, onClose }: Files & Pick<Props, 'from'> & { onClose: () => void }): React.JSX.Element {
  const [code, setCode] = useState(source)
  const [checks, setChecks] = useState(tests)
  const [packages, setPackages] = useState(card.packages.join(', '))
  const [sites, setSites] = useState(card.sites.join(', '))
  const problem = useSkills((state) => state.problem)
  const area = 'field resize-y font-mono text-[0.85rem] leading-relaxed whitespace-pre'
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void useSkills.getState().edit({ from, source: code, tests: checks, packages: toList(packages), sites: toList(sites) }).then(() => { if (!useSkills.getState().problem) onClose() })
      }}
      className="space-y-4"
    >
      <label className="block">
        <span className="mb-1 block text-sm text-mute">skill.js</span>
        <textarea spellCheck={false} rows={16} maxLength={SKILL_LIMITS.source} value={code} onChange={(event) => setCode(event.target.value)} className={area} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm text-mute">tests.js</span>
        <textarea spellCheck={false} rows={9} maxLength={SKILL_LIMITS.source} value={checks} onChange={(event) => setChecks(event.target.value)} className={area} />
      </label>
      <div className="grid gap-4 @lg:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm text-mute">Packages from npm</span>
          <input value={packages} placeholder="None" onChange={(event) => setPackages(event.target.value)} className="field" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-mute">Websites it may contact</span>
          <input value={sites} placeholder="None" onChange={(event) => setSites(event.target.value)} className="field" />
        </label>
      </div>
      {problem && <p role="alert" className="text-amber">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" primary>Test this code</Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </form>
  )
}

export function CodeView({ card, source, tests, from, before, busy }: Props): React.JSX.Element {
  const [file, setFile] = useState<'source' | 'tests'>('source')
  const [comparing, setComparing] = useState(false)
  const [editing, setEditing] = useState(false)
  if (editing) return <Editor card={card} source={source} tests={tests} from={from} onClose={() => setEditing(false)} />
  const code = file === 'source' ? source : tests
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubTabs label="Files" tabs={[{ id: 'source', label: 'skill.js' }, { id: 'tests', label: 'tests.js' }]} value={file} onChange={setFile} />
        <div className="ml-auto flex gap-1">
          {before && (
            <button type="button" aria-pressed={comparing} onClick={() => setComparing(!comparing)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink aria-pressed:bg-cyan/15 aria-pressed:text-cyan">
              Show changes
            </button>
          )}
          <button type="button" onClick={() => void navigator.clipboard.writeText(code)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink active:scale-97">Copy</button>
          {!busy && <button type="button" onClick={() => setEditing(true)} className="rounded-lg px-3 py-1.5 text-sm text-mute transition hover:bg-raised hover:text-ink">Edit</button>}
        </div>
      </div>
      {comparing && before ? <Changes before={before[file]} after={code} /> : code ? <Code code={code} label={file === 'source' ? 'skill.js' : 'tests.js'} /> : <p className="text-mute">Not written yet.</p>}
    </div>
  )
}
