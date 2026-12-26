import { SUN_HEIGHT } from '@shared/scene'
import { useQuality } from '@/lib/look'
import { Slider } from '@/components/Slider'
import { Switch } from '@/components/Switch'
import { useStudio } from '@/stores/studio'
import { ColorField } from './ColorField'

const percent = (value: number): string => `${Math.round(value * 100)}%`
const degrees = (value: number): string => `${value}°`

/** The light of the whole scene. */
export function LightPanel(): React.JSX.Element {
  const light = useStudio((state) => state.light)
  const setLight = useStudio((state) => state.setLight)
  const { sun } = useQuality()
  return (
    <section aria-label="Light" className="space-y-3 p-3 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-medium">Light</h3>
        <ColorField label="Colour of the sun" value={light.sunColor} onChange={(sunColor) => setLight({ sunColor })} />
      </div>
      <Slider label="Sun" value={light.sun} show={percent} onChange={(sun) => setLight({ sun })} />
      <Slider label="Direction" max={360} step={5} value={light.direction} show={degrees} onChange={(direction) => setLight({ direction })} />
      <Slider label="Height" {...SUN_HEIGHT} step={5} value={light.height} show={degrees} onChange={(height) => setLight({ height })} />
      <Slider label="Soft light" value={light.ambient} show={percent} onChange={(ambient) => setLight({ ambient })} />
      <Switch label="Shadows" {...(sun > 0 ? {} : { hint: 'Not drawn at the moment: 3D quality is set to Fast in Settings.' })} checked={light.shadows} onChange={(shadows) => setLight({ shadows })} />
    </section>
  )
}
