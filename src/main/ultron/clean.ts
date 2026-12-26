import { homedir } from 'node:os'

/** Keys as services write them, and tokens of any kind. */
const SECRETS = [/\b(?:sk-|xai-|gsk_|AIza|AQ\.|gh[pousr]_|npm_|eyJ)[\w*.…-]{4,}/g, /\b(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-zA-Z])[\w+/=-]{32,}/g, /\*{2,}[\w-]+/g]
const LONGEST = 600

/** Errors quote what they stumbled over, and that may be something private. What it was about stays readable. */
export function clean(text: string, longest = LONGEST): string {
  const home = homedir()
  let result = text.split('\u0000').join('')
  // Whole addresses first, because parts of them look like other things.
  result = result.replace(/\b((?:https?|wss?):\/\/)(?:[^\s/@]*@)?([^\s/?#"')]+)[^\s"')]*/g, '$1$2')
  if (home.length > 1) result = result.split(home).join('~').split(home.replaceAll('\\', '/')).join('~')
  result = result.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
  for (const pattern of SECRETS) result = result.replace(pattern, (found) => (/[\\/]/.test(found) && /\.\w{1,5}$|^[\\/~]/.test(found) ? found : '[hidden]'))
  return result.replace(/(["“'`])(?:(?!\1)[^\n”]){40,}(["”'`])/g, '$1…$2').slice(0, longest)
}
