import { useEffect, useRef, useState } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { RELEASE } from '@shared/about'
import { CodeBlock } from '@/components/CodeBlock'
import { Icon } from '@/components/Icon'
import { Updates } from './Updates'
import { anchorOf, DOCS, isDoc, readDoc, type DocFile } from '@/lib/docs'

const plugins = [remarkGfm]

function Document({ file, onOpen, onBack }: { file: DocFile; onOpen: (file: DocFile) => void; onBack: () => void }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current = true
    readDoc(file).then(
      (loaded) => current && setText(loaded),
      () => current && setFailed(true)
    )
    return () => void (current = false)
  }, [file])

  const components: Components = {
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    a: ({ href = '', children }) => {
      const [name = '', anchor = ''] = href.split('#')
      if (/^https?:/.test(href)) {
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        )
      }
      const go = (): void => {
        if (isDoc(name)) return onOpen(name)
        const heading = [...(ref.current?.querySelectorAll('h2, h3') ?? [])].find(({ textContent }) => anchorOf(textContent ?? '') === anchor)
        heading?.scrollIntoView({ block: 'start' })
      }
      return (
        <button type="button" onClick={go} className="text-cyan underline underline-offset-2">
          {children}
        </button>
      )
    }
  }

  return (
    <div ref={ref} className="animate-enter">
      <button type="button" onClick={onBack} className="-ml-2 mb-4 flex items-center gap-1.5 rounded-lg px-2 py-1 text-mute transition hover:bg-raised hover:text-ink">
        <span aria-hidden="true">←</span> All documents
      </button>
      {failed && <p role="alert" className="text-amber">This document couldn’t be opened. Installing JAY again may help.</p>}
      {text !== null && (
        <article className="prose-jay max-w-prose">
          <Markdown remarkPlugins={plugins} components={components}>
            {text}
          </Markdown>
        </article>
      )}
    </div>
  )
}

/** What this release is, what hasn't been tried yet, and the documents. */
export function About(): React.JSX.Element {
  const [open, setOpen] = useState<DocFile | null>(null)
  if (open) return <Document key={open} file={open} onOpen={setOpen} onBack={() => setOpen(null)} />
  return (
    <div className="max-w-prose animate-enter space-y-7">
      <section>
        <p className="font-wide text-2xl font-semibold">{RELEASE.name}</p>
        <p className="mt-1 text-mute">
          Version {RELEASE.version}, {RELEASE.stage.toLowerCase()}
        </p>
      </section>
      <Updates />
      <section aria-label="Before you rely on it" className="space-y-2 border-l-2 border-amber pl-4">
        <p className="font-medium">This is a test version.</p>
        <p className="text-mute">JAY has never been connected to a physical machine. The machines you can add without an address are simulated, and Physics is for learning, not an engineering analysis.</p>
        <p className="text-mute">The Windows, macOS and ARM versions, real cameras and microphones, and paid AI services with a real key haven’t been tried yet.</p>
        <button type="button" onClick={() => setOpen('TESTING.md')} className="text-cyan underline underline-offset-2">
          See everything that is tested, and what isn’t
        </button>
      </section>
      <section>
        <h4 className="mb-2 font-medium">Documents</h4>
        <ul className="divide-y divide-line border-y border-line">
          {DOCS.map(({ file, title, about }) => (
            <li key={file}>
              <button type="button" onClick={() => setOpen(file)} className="flex w-full items-center justify-between gap-4 px-1 py-3 text-left transition hover:bg-raised">
                <span>
                  <span className="block">{title}</span>
                  <span className="block text-sm text-mute">{about}</span>
                </span>
                <span className="shrink-0 -rotate-90 text-mute">
                  <Icon name="down" />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-mute">They are part of JAY, so you can read them without the internet.</p>
      </section>
    </div>
  )
}
