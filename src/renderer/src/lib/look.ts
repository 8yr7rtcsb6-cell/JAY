import { useMemo } from 'react'
import { RENDER_QUALITIES, TEXT_SIZES, type LookSettings } from '@shared/look'
import type { Lighting } from '@shared/scene'
import { useSystem } from '@/stores/system'

type Quality = (typeof RENDER_QUALITIES)[number]

/** A colour of the theme, as `styles/index.css` has it. */
export const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()

export interface CoreColours {
  main: string
  deep: string
  bright: string
  /** Light adds up on a dark background and only washes out on a bright one. */
  adds: boolean
}
let coreColours: CoreColours | null = null

/** Asked for in every frame, so it is read only once per theme. */
export function readCoreColours(): CoreColours {
  const read = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--core-${name}`).trim()
  return (coreColours ??= { main: read('main'), deep: read('deep'), bright: read('bright'), adds: read('adds') === '1' })
}

/** Whether the system or the user wants less motion. */
export const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches || useSystem.getState().settings.look.calm

export function applyLook({ theme, textSize, calm }: LookSettings): void {
  const { dataset, style } = document.documentElement
  dataset['theme'] = theme
  dataset['calm'] = String(calm)
  style.fontSize = `${(TEXT_SIZES.find(({ id }) => id === textSize)?.scale ?? 1) * 100}%`
  coreColours = null
}

/** Keeps the page in line with the settings. */
export function watchLook(): () => void {
  applyLook(useSystem.getState().settings.look)
  return useSystem.subscribe(({ settings }, before) => {
    if (settings.look !== before.settings.look) applyLook(settings.look)
  })
}

const qualityOf = (id: string): Quality => RENDER_QUALITIES.find((entry) => entry.id === id) ?? RENDER_QUALITIES[1]
export const quality = (): Quality => qualityOf(useSystem.getState().settings.quality)
export const useQuality = (): Quality => useSystem((state) => qualityOf(state.settings.quality))

/** Pixels per pixel of the layout for whoever has a renderer of their own. */
export function pixelRatio(): number {
  const [least, most] = quality().pixels
  return Math.min(most, Math.max(least, window.devicePixelRatio))
}

/** The scene's light, without shadows when this computer should save itself the trouble. */
export function useDrawnLight(light: Lighting): Lighting {
  const { sun } = useQuality()
  return useMemo(() => (sun > 0 ? light : { ...light, shadows: false }), [light, sun])
}
