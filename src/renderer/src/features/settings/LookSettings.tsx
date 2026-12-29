import { QUALITY_CHOICES, TEXT_SIZES } from '@shared/look'
import { Choices } from '@/components/Choices'
import { Switch } from '@/components/Switch'
import { ThemeChoice } from '@/components/ThemeChoice'
import { useQuality } from '@/lib/look'
import { useSystem } from '@/stores/system'
import { Group } from './fields'

export function LookSettings(): React.JSX.Element {
  const look = useSystem((state) => state.settings.look)
  const update = useSystem((state) => state.updateSettings)
  return (
    <Group>
      <ThemeChoice />
      <Choices label="Size of text and controls" options={TEXT_SIZES} value={look.textSize} onChange={(textSize) => void update({ look: { ...look, textSize } })} />
      <Switch
        label="Less motion"
        hint="Holds JAY’s core still and lets things appear without sliding. If your system asks for less motion, JAY does this anyway."
        checked={look.calm}
        onChange={(calm) => void update({ look: { ...look, calm } })}
      />
    </Group>
  )
}

export function QualitySettings(): React.JSX.Element {
  const quality = useSystem((state) => state.settings.quality)
  const update = useSystem((state) => state.updateSettings)
  const drawn = useQuality()
  return (
    <Group>
      <Choices label="Quality" options={QUALITY_CHOICES} value={quality} onChange={(next) => void update({ quality: next })} />
      {quality === 'auto' && <p role="status">On this computer JAY picked {drawn.name}.</p>}
      <p className="text-sm text-mute">
        For everything JAY draws in 3D: Studio, CAD, Physics, Forge and the asset previews. It changes only the picture. Your models, simulations and exported files stay the
        same.
      </p>
    </Group>
  )
}
