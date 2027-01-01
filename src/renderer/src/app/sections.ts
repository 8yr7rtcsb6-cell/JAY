/** Their keys are in `shared/shortcuts.ts`, as `go:` and the id. */
export const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'vision', label: 'Vision' },
  { id: 'studio', label: 'Studio' },
  { id: 'cad', label: 'CAD' },
  { id: 'physics', label: 'Physics' },
  { id: 'imagine', label: 'Imagine' },
  { id: 'council', label: 'Council' },
  { id: 'forge', label: 'Forge' },
  { id: 'projects', label: 'Projects' },
  { id: 'assets', label: 'Assets' },
  { id: 'computer', label: 'Computer' },
  { id: 'skills', label: 'Skills' },
  { id: 'memory', label: 'Memory' },
  { id: 'connections', label: 'Connections' },
  { id: 'settings', label: 'Settings' }
] as const

/** These aren't in the list, because only administrators have them. They open them from the title bar. */
export type SectionId = (typeof SECTIONS)[number]['id'] | 'security' | 'ultron' | 'admin'
