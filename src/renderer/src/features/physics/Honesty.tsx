import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'

const INCLUDED = ['Gravity, falling and throwing', 'Collisions, bouncing and friction', 'Hinges, sliders, springs and ideal gears', 'Motors with a speed and a strength', 'Air resistance as a rough estimate']
const MISSING = [
  'Stress, bending, cracks, fatigue and wear',
  'Play, tolerances and friction in bearings',
  'Heat, vibration, liquids and air flow',
  'Real material data for your part or batch',
  'Safety factors, standards and any validation'
]

const List = ({ title, items }: { title: string; items: string[] }): React.JSX.Element => (
  <div>
    <h3 className="font-medium">{title}</h3>
    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-mute">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  </div>
)

/** Always in view, so nobody takes a sandbox for an engineering analysis. */
export function Honesty(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="glass px-3 py-1.5 text-left text-sm text-amber transition hover:bg-raised"
      >
        For learning, not an engineering analysis
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="honesty-title"
        onClose={() => setOpen(false)}
        onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
        className="m-auto max-h-[85vh] w-[46rem] max-w-[90vw] overflow-y-auto rounded-2xl border border-line bg-hull p-6 text-ink backdrop:bg-abyss/70"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="honesty-title" className="font-wide text-xl font-semibold">
            What this sandbox can tell you
          </h2>
          <IconButton icon="close" label="Close" onClick={() => setOpen(false)} className="-mt-1 -mr-1" />
        </div>
        <p className="mt-3">
          It shows how rigid things move, so you can learn, explore and try out an idea. Nobody has validated it for engineering work, and it can’t tell you whether a part is strong enough or a machine is safe.
        </p>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <List title="Calculated here" items={INCLUDED} />
          <List title="Not in here at all" items={MISSING} />
        </div>
        <h3 className="mt-5 font-medium">When something depends on the answer</h3>
        <p className="mt-1.5 text-mute">
          Use software made for analysis, check it against a hand calculation or a real test, and let a qualified engineer sign it off. FreeCAD has a free workbench for stress analysis (FEM, with CalculiX). JAY can’t do that kind of analysis, and a good-looking run here doesn’t replace it.
        </p>
        <h3 className="mt-5 font-medium">Even for motion</h3>
        <p className="mt-1.5 text-mute">
          Friction and bounce are typical values and vary a lot in reality. After several collisions, tiny differences grow into completely different outcomes. “Check this run” under World shows from when on that happens.
        </p>
        <Button primary className="mt-6" onClick={() => setOpen(false)}>
          Got it
        </Button>
      </dialog>
    </>
  )
}
