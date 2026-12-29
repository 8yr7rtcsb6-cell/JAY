import { useMemo } from 'react'
import { RENDER_QUALITIES, TEXT_SIZES, type DrawnQuality, type LookSettings, type RenderQuality } from '@shared/look'
import type { Lighting } from '@shared/scene'
import { useSystem } from '@/stores/system'
import { qualityFor } from './computer'
import { forgetCoreColours } from './coreColours'
import { graphics } from './webgl'

export { readCoreColours } from './coreColours'

type Quality = (typeof RENDER_QUALITIES)[number]

/** A colour of the theme, as `styles/index.css` has it. */
export const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()

let motion: MediaQueryList | null = null
/** Whether the system or the user wants less motion. Asked for in every frame. */
export const isCalm = (): boolean => (motion ??= matchMedia('(prefers-reduced-motion: reduce)')).matches || useSystem.getState().settings.look.calm

export function applyLook({ theme, textSize, calm }: LookSettings): void {
  const { dataset, style } = document.documentElement
  dataset['theme'] = theme
  dataset['calm'] = String(calm)
  style.fontSize = `${(TEXT_SIZES.find(({ id }) => id === textSize)?.scale ?? 1) * 100}%`
  forgetCoreColours()
}

/** Keeps the page in line with the settings. */
export function watchLook(): () => void {
  applyLook(useSystem.getState().settings.look)
  return useSystem.subscribe(({ settings }, before) => {
    if (settings.look !== before.settings.look) applyLook(settings.look)
  })
}

let fitting: DrawnQuality | null = null
const fits = (): DrawnQuality =>
  (fitting ??= qualityFor({ renderer: graphics().renderer, threads: navigator.hardwareConcurrency, memoryGb: 'deviceMemory' in navigator ? Number(navigator.deviceMemory) : undefined }))
const qualityOf = (id: RenderQuality): Quality => {
  const drawn = id === 'auto' ? fits() : id
  return RENDER_QUALITIES.find((entry) => entry.id === drawn) ?? RENDER_QUALITIES[1]
}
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
