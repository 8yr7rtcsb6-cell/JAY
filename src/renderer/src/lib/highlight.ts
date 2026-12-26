export interface Piece {
  kind: 'plain' | 'comment' | 'text' | 'word' | 'number'
  text: string
}
const PARTS = new RegExp(
  [
    String.raw`(?<comment>\/\/.*|\/\*[\s\S]*?(?:\*\/|$))`,
    String.raw`(?<text>'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|\x60(?:\\[\s\S]|[^\x60\\])*\x60?)`,
    String.raw`(?<word>\b(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|yield)\b)`,
    String.raw`(?<number>\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b)`
  ].join('|'),
  'g'
)

/** Colours for JavaScript, line by line. Good enough to read by, and it never changes a character. */
export function highlight(code: string): Piece[][] {
  const pieces: Piece[] = []
  let at = 0
  for (const match of code.matchAll(PARTS)) {
    if (match.index > at) pieces.push({ kind: 'plain', text: code.slice(at, match.index) })
    const kind = (['comment', 'text', 'word', 'number'] as const).find((entry) => match.groups?.[entry] !== undefined) ?? 'plain'
    pieces.push({ kind, text: match[0] })
    at = match.index + match[0].length
  }
  pieces.push({ kind: 'plain', text: code.slice(at) })
  const lines: Piece[][] = [[]]
  for (const { kind, text } of pieces) {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part) lines.at(-1)?.push({ kind, text: part })
    })
  }
  return lines
}
