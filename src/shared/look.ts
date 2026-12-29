/** How JAY looks. The colours of each theme are in `styles/index.css`, except the first one the window shows. */
export const THEMES = [
  { id: 'midnight', name: 'Midnight', about: 'Dark navy and cyan', background: '#050c1c' },
  { id: 'graphite', name: 'Graphite', about: 'Neutral grey and ice blue', background: '#0e1012' },
  { id: 'aurora', name: 'Aurora', about: 'Deep green and mint', background: '#04130f' },
  { id: 'dusk', name: 'Dusk', about: 'Deep violet and lilac', background: '#0f0a1f' },
  { id: 'daylight', name: 'Daylight', about: 'Light, for bright rooms', background: '#f3f7fc' },
  { id: 'contrast', name: 'High contrast', about: 'Black, white and bright cyan', background: '#000000' }
] as const
export type ThemeId = (typeof THEMES)[number]['id']

export const TEXT_SIZES = [
  { id: 'small', name: 'Small', scale: 0.9 },
  { id: 'normal', name: 'Normal', scale: 1 },
  { id: 'large', name: 'Large', scale: 1.15 }
] as const
export type TextSize = (typeof TEXT_SIZES)[number]['id']

export interface LookSettings {
  theme: ThemeId
  textSize: TextSize
  /** Less motion than the system asks for. It can't switch motion on that the system switched off. */
  calm: boolean
}

export const RENDER_QUALITIES = [
  { id: 'fast', name: 'Fast', about: 'No shadows, no smoothed edges. For older computers and long battery life.', pixels: [1, 1], smooth: false, sun: 0, lamp: 0 },
  { id: 'balanced', name: 'Balanced', about: 'Shadows and smooth edges. Right for most computers.', pixels: [1, 2], smooth: true, sun: 2048, lamp: 512 },
  { id: 'fine', name: 'Fine', about: 'Sharper edges and shadows. Draws up to four times as many pixels, so it wants a real graphics card.', pixels: [2, 3], smooth: true, sun: 4096, lamp: 1024 }
] as const satisfies readonly {
  id: string
  name: string
  about: string
  /** Fewest and most pixels per pixel of the layout. */
  pixels: [number, number]
  smooth: boolean
  /** Width of the shadow pictures. 0 means no shadows. */
  sun: number
  lamp: number
}[]
export type DrawnQuality = (typeof RENDER_QUALITIES)[number]['id']

export const QUALITY_CHOICES = [
  { id: 'auto', name: 'Automatic', about: 'JAY looks at the graphics card, processor and memory, and picks Fast or Balanced.' },
  ...RENDER_QUALITIES
] as const
export type RenderQuality = (typeof QUALITY_CHOICES)[number]['id']
