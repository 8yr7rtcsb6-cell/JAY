import { TURN_SPEED_RANGE, type GestureSettings as Gestures, type PalmAction } from '@shared/hands'
import { Slider } from '@/components/Slider'
import { Switch } from '@/components/Switch'
import { HandTuning } from '@/features/hands/HandTuning'
import { useSystem } from '@/stores/system'
import { Group } from './fields'

const PALMS: Record<PalmAction, string> = { nothing: 'Does nothing', undo: 'Undoes the last step in the 3D workspace', stop: 'Stops JAY’s answer and voice' }
const HANDS: Record<Gestures['use'], string> = { both: 'Both hands', left: 'Only my left hand', right: 'Only my right hand' }

export function GestureSettings(): React.JSX.Element {
  const hands = useSystem((state) => state.settings.hands)
  const update = useSystem((state) => state.updateHands)
  const { gestures } = hands
  const change = (patch: Partial<Gestures>): void => void update({ gestures: { ...gestures, ...patch } })
  return (
    <>
      <Group>
        <Switch
          label="Follow my hands"
          hint="Works while the camera is on, entirely on this computer. You can also switch it on in Vision, and calibrate there."
          checked={hands.enabled}
          onChange={(enabled) => void update({ enabled })}
        />
        <Switch
          label="Move 3D objects with my hands"
          hint="Pinch to grab, move your hand, let go to drop. Needs the camera behind the 3D scene. Mouse and keyboard keep working."
          checked={hands.control}
          onChange={(control) => void update({ control })}
        />
      </Group>
      <Group title="Gestures">
        <Switch label="Turn my wrist to turn the object" checked={gestures.turn} onChange={(turn) => change({ turn })} />
        {gestures.turn && (
          <Slider label="How far it turns" {...TURN_SPEED_RANGE} step={0.25} value={gestures.turnSpeed} show={(value) => `${value}×`} onChange={(turnSpeed) => change({ turnSpeed })} />
        )}
        <Switch
          label="Resize with two hands"
          hint={gestures.use === 'both' ? 'Apart to enlarge, together to shrink.' : 'Needs both hands, so it does nothing at the moment.'}
          checked={gestures.resize}
          onChange={(resize) => change({ resize })}
        />
        <Switch label="Highlight what I point at" checked={gestures.highlight} onChange={(highlight) => change({ highlight })} />
        <label className="block">
          Hands that move objects
          <select value={gestures.use} onChange={(event) => change({ use: event.target.value as Gestures['use'] })} className="field mt-1.5">
            {Object.entries(HANDS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Holding up an open palm for a second
          <select value={gestures.palm} onChange={(event) => change({ palm: event.target.value as PalmAction })} className="field mt-1.5">
            {Object.entries(PALMS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </Group>
      <Group title="Tracking">
        <HandTuning />
      </Group>
    </>
  )
}
