import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}
const plugins = [remarkGfm]

/** Markdown written by a model. Raw HTML in it is never rendered. */
export function Reply({ children }: { children: string }): React.JSX.Element {
  return (
    <div className="prose-jay">
      <Markdown remarkPlugins={plugins} components={components}>
        {children}
      </Markdown>
    </div>
  )
}
