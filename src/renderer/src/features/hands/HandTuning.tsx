import { CONFIDENCE_RANGE } from '@shared/hands'
import { Button } from '@/components/Button'
import { Slider } from '@/components/Slider'
import { Switch } from '@/components/Switch'
import { useSystem } from '@/stores/system'

const percent = (value: number): string => `${Math.round(value * 100)}%`

/** Everything that changes how hands are followed. Shown beside the camera and in Settings. */
export function HandTuning(): React.JSX.Element {
  const hands = useSystem((state) => state.settings.hands)
  const update = useSystem((state) => state.updateHands)
  return (
    <div className="@container">
      <div className="grid gap-x-8 gap-y-4 @md:grid-cols-2">
        <Slider
          label="Smoothing"
          hint="More is calmer, less is quicker."
          value={hands.smoothing}
          show={percent}
          onChange={(smoothing) => void update({ smoothing })}
        />
        <Slider
          label="Sensitivity"
          hint="More reacts to smaller and shorter gestures."
          value={hands.sensitivity}
          show={percent}
          onChange={(sensitivity) => void update({ sensitivity })}
        />
        <Slider
          label="Certainty to find a hand"
          hint="Raise it if JAY sees hands that aren’t there."
          {...CONFIDENCE_RANGE}
          value={hands.detection}
          show={percent}
          onChange={(detection) => void update({ detection })}
        />
        <Slider
          label="Certainty to keep following"
          hint="Lower it if JAY loses your hand too easily."
          {...CONFIDENCE_RANGE}
          value={hands.tracking}
          show={percent}
          onChange={(tracking) => void update({ tracking })}
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <Switch
          label="Use the graphics card"
          hint="Try it if JAY looks at fewer than 20 pictures a second, and compare. Turn it off again if hands get slower or jump."
          checked={hands.card}
          onChange={(card) => void update({ card })}
        />
        <Switch label="Show the skeleton" checked={hands.skeleton} onChange={(skeleton) => void update({ skeleton })} />
        {hands.calibration && (
          <Button onClick={() => void update({ calibration: null })}>Forget the calibration</Button>
        )}
      </div>
    </div>
  )
}
