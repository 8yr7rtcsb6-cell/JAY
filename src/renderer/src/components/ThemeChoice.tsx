import { THEMES } from '@shared/look'
import { useSystem } from '@/stores/system'
import { Choices } from './Choices'

/** The sample carries its own theme, so its colours always are the real ones. */
export function ThemeChoice(): React.JSX.Element {
  const look = useSystem((state) => state.settings.look)
  const update = useSystem((state) => state.updateSettings)
  return (
    <Choices
      label="Theme"
      value={look.theme}
      onChange={(theme) => void update({ look: { ...look, theme } })}
      options={THEMES.map(({ id, name, about }) => ({
        id, name, about,
        sample: (
          <span aria-hidden data-sample={id} className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-abyss">
            <span className="size-4 rounded-full border-2 border-cyan bg-raised" />
          </span>
        )
      }))}
    />
  )
}
