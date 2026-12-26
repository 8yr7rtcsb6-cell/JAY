import { DETAILS, EDUCATIONAL, GRAVITIES, PHYSICS_LIMITS, type Detail, type PhysicsSettings } from '@shared/physics'
import { Button } from '@/components/Button'
import { NumberField } from '@/components/NumberField'
import { PlanNote } from '@/components/PlanNote'
import { Slider } from '@/components/Slider'
import { Switch } from '@/components/Switch'
import { download } from '@/lib/download'
import { tableOf } from '@/lib/physics/recording'
import { DETAIL_HINTS, usePhysics } from '@/stores/physics'
import { usePlan } from '@/stores/plan'
import { useProjects } from '@/stores/projects'
import { useStudio } from '@/stores/studio'
import { Labelled, Pick } from './Labelled'

const DETAIL_OPTIONS = (Object.keys(DETAILS) as Detail[]).map((id) => ({ id, label: DETAILS[id].label }))

function Trust(): React.JSX.Element {
  const { recording, comparison, compare } = usePhysics()
  const name = comparison && comparison !== 'busy' ? (recording?.plan.bodies[comparison.body]?.name ?? '') : ''
  return (
    <section aria-label="Check this run" className="space-y-2 p-3 text-sm">
      <h3 className="font-medium">Check this run</h3>
      <p className="text-mute">Calculates it again with steps four times as small. If the two differ a lot, the numbers can’t be trusted.</p>
      <Button className="w-full py-1.5!" disabled={!recording?.summary || comparison === 'busy'} onClick={compare}>
        {comparison === 'busy' ? 'Checking' : 'Check'}
      </Button>
      <div role="status" className="empty:hidden">
        {comparison && comparison !== 'busy' && (
          <p className={comparison.apartFrom === null ? '' : 'text-amber'}>
            {comparison.apartFrom === null
              ? `Both runs stay within ${Number(comparison.most.toPrecision(2))} mm of each other. That says the calculation is steady, not that reality would do the same.`
              : `The runs drift apart after ${comparison.apartFrom.toFixed(2)} s, by up to ${Number(comparison.most.toPrecision(2))} mm for ${name}. After that moment, see this as one of many possible outcomes.`}
          </p>
        )}
      </div>
    </section>
  )
}

export function WorldTab(): React.JSX.Element {
  const { physics, setPhysics } = useStudio()
  const { settings } = physics
  const recording = usePhysics((state) => state.recording)
  const change = (patch: Partial<PhysicsSettings>, what = ''): void => setPhysics({ ...physics, settings: { ...settings, ...patch } }, what)
  const longest = usePlan((state) => state.access.limits.simulationSeconds)
  const known = GRAVITIES.find(({ value }) => value === settings.gravity)
  const project = useProjects((state) => state.projects.find(({ id }) => id === state.currentId)?.name ?? '')

  return (
    <div className="divide-y divide-line">
      <section aria-label="World" className="space-y-3 p-3 text-sm">
        <Pick
          label="Gravity"
          value={known?.id ?? 'own'}
          options={[...GRAVITIES, ...(known ? [] : [{ id: 'own' as const, label: 'Own value' }])]}
          onChange={(id) => {
            const picked = GRAVITIES.find((entry) => entry.id === id)
            if (picked) change({ gravity: picked.value })
          }}
        />
        <Labelled label="Strength" unit="m/s²">
          <NumberField label="Gravity" min={0} value={settings.gravity} onCommit={(gravity) => change({ gravity: Math.min(gravity, PHYSICS_LIMITS.gravity) })} />
        </Labelled>
        <Switch label="Ground" hint={settings.ground ? undefined : 'Things fall on for ever.'} checked={settings.ground} onChange={(ground) => change({ ground })} />
        {settings.ground && (
          <Labelled label="Its friction" unit="">
            <NumberField label="Friction of the ground" min={0} value={settings.groundFriction} onCommit={(friction) => change({ groundFriction: Math.min(2, friction) })} />
          </Labelled>
        )}
        <Switch label="Air resistance" hint="A rough estimate from the size and speed." checked={settings.air} onChange={(air) => change({ air })} />
      </section>
      <section aria-label="Run" className="space-y-3 p-3 text-sm">
        <Slider label="Length of the run" min={PHYSICS_LIMITS.seconds.min} max={longest} step={1} value={Math.min(longest, settings.seconds)} show={(value) => `${value} s`} onChange={(seconds) => change({ seconds }, 'seconds')} />
        <PlanNote feature="simulation">{settings.seconds > longest ? `This project is set to ${settings.seconds} s. Runs over ${longest} s belong to JAY Professional.` : `Runs over ${longest} s belong to JAY Professional.`}</PlanNote>
        <Pick label="Accuracy" value={settings.detail} options={DETAIL_OPTIONS} onChange={(detail) => change({ detail })} />
        <p className="text-mute">{DETAILS[settings.detail].rate} steps a second. {DETAIL_HINTS[settings.detail]}</p>
      </section>
      <Trust />
      <section aria-label="Save the numbers" className="space-y-2 p-3 text-sm">
        <Button className="w-full py-1.5!" disabled={!recording?.summary} onClick={() => recording && download(new Blob([tableOf(recording, physics, project)], { type: 'text/csv' }), `${project} simulation.csv`)}>
          Save as a table (CSV)
        </Button>
        <p className="text-mute">Its first line says: {EDUCATIONAL}</p>
      </section>
    </div>
  )
}
