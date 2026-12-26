import { useEffect, useState } from 'react'
import { LIBRARY_LIMITS } from '@shared/library'
import { Button, ConfirmButton } from '@/components/Button'
import { NameField } from '@/components/NameField'
import { openItem } from '@/lib/openItem'
import { flushPersist } from '@/lib/persist'
import { formatWhen } from '@/lib/time'
import { useCad } from '@/stores/cad'
import { useFiling } from '@/stores/filing'
import { useProjects } from '@/stores/projects'
import { Versions } from './Versions'
import { countLabel, KIND_LABEL, type Work } from './work'
import { WorkPicture } from './WorkPicture'

function About({ id }: { id: string }): React.JSX.Element {
  const saved = useProjects((state) => state.projects.find((project) => project.id === id)?.about ?? '')
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  return (
    <label className="block text-sm text-mute">
      What it’s for
      <textarea
        rows={2}
        maxLength={LIBRARY_LIMITS.about}
        placeholder="A stand for my microphone"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => draft.trim() !== saved && useProjects.getState().describe(id, draft)}
        className="field mt-1 resize-none text-base text-ink"
      />
    </label>
  )
}

export function WorkDetails({ work, onClose }: { work: Work; onClose: () => void }): React.JSX.Element {
  const { kind, id, name, updatedAt, count } = work
  const { folders, filing, pictures, file } = useFiling()
  const store = kind === 'projects' ? useProjects.getState() : useCad.getState()
  const [notice, setNotice] = useState('')

  const save = async (): Promise<void> => {
    await flushPersist()
    const reply = await window.jay.library.export({ kind, id })
    setNotice(reply.ok ? (reply.value ? 'Saved.' : '') : reply.message)
  }
  const remove = (): void => {
    onClose()
    if (kind === 'projects') useProjects.getState().remove(id)
    else useCad.getState().removeDesign(id)
  }

  return (
    <aside aria-label={name} className="w-full shrink-0 animate-enter space-y-4 overflow-y-auto pr-1 pb-6 @xl:w-72">
      <Button className="py-1.5! text-sm @xl:hidden" onClick={onClose}>
        All projects
      </Button>
      <WorkPicture kind={kind} url={count > 0 ? pictures[id]?.url : null} className="max-h-52 w-full rounded-xl" />
      <NameField label="Name" value={name} onSave={(next) => store.rename(id, next)} className="py-1.5! text-lg font-medium" />
      <p className="text-sm text-mute">
        {KIND_LABEL[kind]}, {countLabel(kind, count)}, edited {formatWhen(updatedAt)}
      </p>
      <Button primary className="w-full" onClick={() => openItem({ kind, id })}>
        Open
      </Button>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 text-sm text-mute">
        <label htmlFor="work-folder">Folder</label>
        <select id="work-folder" value={filing[id] ?? ''} onChange={(event) => file([{ kind, id }], event.target.value || null)} className="field py-1! text-ink">
          <option value="">None</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </select>
      </div>
      {kind === 'projects' && <About id={id} />}
      <Versions work={work} />
      <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
        <div className="flex gap-2">
          <Button className="py-1.5! text-sm" onClick={() => store.duplicate(id)}>
            Duplicate
          </Button>
          <Button className="py-1.5! text-sm" title="Saves its data as JSON. For a 3D file, use Forge or CAD." onClick={() => void save()}>
            Export data
          </Button>
        </div>
        <ConfirmButton label="Delete" target={name} onConfirm={remove} />
      </div>
      {notice && (
        <p role="status" className="text-sm text-mute">
          {notice}
        </p>
      )}
    </aside>
  )
}
