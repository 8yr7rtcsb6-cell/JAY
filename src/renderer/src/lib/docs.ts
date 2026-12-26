/** The documents in `docs/`, which come with JAY and can be read without the internet. */
const files = import.meta.glob<string>('../../../../docs/*.md', { query: '?raw', import: 'default' })

export const DOCS = [
  { file: 'RELEASE_NOTES.md', title: 'Release notes', about: 'What is in this version' },
  { file: 'TESTING.md', title: 'What is tested, and what isn’t', about: 'Simulated machines and everything nobody has tried yet' },
  { file: 'USER_MANUAL.md', title: 'User manual', about: 'Everything JAY can do, and how' },
  { file: 'TROUBLESHOOTING.md', title: 'Troubleshooting', about: 'When something doesn’t work' },
  { file: 'INSTALLATION.md', title: 'Installation', about: 'Installing, updating and removing JAY' },
  { file: 'PRIVACY.md', title: 'Privacy', about: 'What stays here, and what can leave this computer' },
  { file: 'RUNNING_JAY.md', title: 'Running JAY for others', about: 'For whoever runs the online accounts' },
  { file: 'THIRD_PARTY.md', title: 'Licences', about: 'JAY’s own, and those of everything inside it' }
] as const
export type DocFile = (typeof DOCS)[number]['file']
export const isDoc = (file: string): file is DocFile => DOCS.some((doc) => doc.file === file)

export async function readDoc(file: DocFile): Promise<string> {
  const load = Object.entries(files).find(([path]) => path.endsWith(`/${file}`))?.[1]
  if (!load) throw new Error(`${file} is missing`)
  return load()
}

/** The name of a heading in a link, as GitHub makes it. */
export const anchorOf = (heading: string): string =>
  heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-')
