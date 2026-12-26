export interface CoreColours {
  main: string
  deep: string
  bright: string
  /** Light adds up on a dark background and only washes out on a bright one. */
  adds: boolean
}
let known: CoreColours | null = null

/** Asked for in every frame, so it is read only once per theme. */
export function readCoreColours(): CoreColours {
  const read = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--core-${name}`).trim()
  return (known ??= { main: read('main'), deep: read('deep'), bright: read('bright'), adds: read('adds') === '1' })
}
export const forgetCoreColours = (): void => void (known = null)
