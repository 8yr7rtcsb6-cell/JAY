import { useEffect } from 'react'
import { TOOL_INFO, TOOLS, type ToolStatus } from '@shared/engineering'
import { Button } from '@/components/Button'
import { useTools } from '@/stores/tools'

function describe({ state, version, path }: ToolStatus): string {
  if (state === 'ready') return `Version ${version || 'unknown'}, ${path}`
  return state === 'missing' ? 'Not found on this computer' : `${path} is there, but a test job failed`
}

/** FreeCAD, Blender and OrcaSlicer: whether they work, and where they are. */
export function ToolSettings(): React.JSX.Element {
  const { tools, looking, look, choose, forget } = useTools()
  useEffect(() => void look(), [look])
  return (
    <>
      <p className="text-sm text-mute">
        All three are optional, free and open source. JAY starts them in the background for one job at a time, in an empty folder and without your
        settings or add-ons. They get checked numbers and files, never a script.
      </p>
      {TOOLS.map((id) => {
        const { name, use, site } = TOOL_INFO[id]
        const status = tools?.find((tool) => tool.id === id)
        return (
          <div key={id}>
            <p>
              {name} <span className="text-mute">{use}</span>
            </p>
            <p className={`mt-0.5 text-sm break-all select-text ${status?.state === 'broken' ? 'text-amber' : 'text-mute'}`}>{status ? describe(status) : 'Looking'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button className="py-1.5! text-sm" disabled={looking} onClick={() => void choose(id)}>
                Choose program
              </Button>
              {status?.chosen && (
                <Button className="py-1.5! text-sm" disabled={looking} onClick={() => void forget(id)}>
                  Find it automatically
                </Button>
              )}
              {status && status.state !== 'ready' && (
                <a href={site} target="_blank" rel="noreferrer" className="px-1 text-sm text-cyan underline underline-offset-3">
                  Get {name}
                </a>
              )}
            </div>
          </div>
        )
      })}
      <Button className="py-1.5! text-sm" disabled={looking} onClick={() => void look(true)}>
        {looking ? 'Looking' : 'Look again'}
      </Button>
    </>
  )
}
