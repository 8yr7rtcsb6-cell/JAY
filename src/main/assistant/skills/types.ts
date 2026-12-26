/** A command that runs on this machine without an AI model. */
export interface Skill {
  /** Typed as `/name`. Lowercase. */
  name: string
  description: string
  /** Returns Markdown. */
  run: (args: string) => string | Promise<string>
}
