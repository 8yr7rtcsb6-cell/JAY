/** Ollama marks models that run on its servers instead of this computer with this ending. */
const CLOUD = /[:-]cloud$/i

/** `name`, `name:tag` or `namespace/name:tag`. Cloud models are refused, because JAY is local. */
export function isModelName(value: string): boolean {
  return /^([\w.-]+\/){0,2}[\w.-]+(:[\w.-]+)?$/.test(value) && value.length <= 200 && !CLOUD.test(value)
}
