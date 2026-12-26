/** Only a leading `/word` counts, so a message such as "/usr/bin is missing" goes to the model. */
export function parseCommand(text: string): { name: string; args: string } | null {
  const match = /^\/([a-z][a-z-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!match?.[1]) return null
  return { name: match[1].toLowerCase(), args: match[2]?.trim() ?? '' }
}
