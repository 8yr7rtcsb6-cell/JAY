import type { SceneObject } from '@shared/scene'
import { tidy } from './stageCommands'

const LONGEST = 2_000

const VERBS =
  /^(?:create|make|build|add|model|design|draw|construct|generate|spawn|summon|put|place|move|shift|rotate|turn|tilt|spin|flip|resize|scale|stretch|shrink|enlarge|widen|raise|lower|colou?r|paint|recolou?r|arrange|align|cent(?:er|re)|distribute|line up|stack|assemble|disassemble|combine|join|attach|connect|group|ungroup|explode|duplicate|copy|clone|mirror|delete|remove|replace|swap|rename|give|set|change|lift|drop|stand|lay|turn|swap|double|halve|i (?:want|need|would like)|id like|lets|show me|there should be|the .+ (?:should|needs to|has to))\b/

const IN_3D =
  /\b(?:3 ?d|mm|cm|millimet(?:re|er)s?|centimet(?:re|er)s?|inch(?:es)?|degrees|objects?|shapes?|parts?|components?|pieces?|cubes?|box(?:es)?|spheres?|balls?|cylinders?|cones?|pyramids?|wedges?|prisms?|domes?|capsules?|torus|rings?|tubes?|pipes?|gears?|cogs?|lamps?|workspace|scene|selected|selection|exploded|metallic|taller|wider|deeper|thicker|thinner|upright)\b/

/** Things people also create, move and change that aren't made of shapes. */
const ELSEWHERE =
  /\b(?:code|function|script|program|app|class|component in|react|css|html|javascript|typescript|python|java|rust|sql|regex|api|json|csv|query|unit tests?|website|web ?page|email|e mail|letter|essay|story|poem|song|joke|haiku|text|sentence|paragraph|title|summary|summari[sz]e|translat\w+|list|plan|schedule|agenda|recipe|report|document|spreadsheet|slides?|presentation|photo|picture|image|video|chart|plot|graph|diagram|reminder|note|calendar|meeting|file|folder|password|conversation|chat|argument|example|suggestions?|ideas?|names? for)\b/

/**
 * Whether a message could be an instruction for the 3D workspace. A model makes the final call, so
 * this only has to keep ordinary questions out of its way. In Studio less has to point to 3D.
 */
export function mayBeBuilding(text: string, objects: Pick<SceneObject, 'name'>[], inStudio: boolean): boolean {
  if (text.length > LONGEST || text.includes('```')) return false
  const plain = tidy(text)
  if (!VERBS.test(plain) || ELSEWHERE.test(plain)) return false
  if (inStudio || IN_3D.test(plain)) return true
  return objects.some(({ name }) => {
    const known = name.toLowerCase().replace(/ \d+$/, '')
    return known.length > 2 && ` ${plain} `.includes(` ${known} `)
  })
}
