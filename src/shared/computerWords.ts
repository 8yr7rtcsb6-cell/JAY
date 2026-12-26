import type { FileKind, Repeat, Step } from './computer'

/** Understands everyday requests to the computer without an AI model. */

export const READABLE = ['pdf', 'docx', 'odt', 'pptx', 'odp', 'xlsx', 'ods', 'txt', 'md', 'csv', 'tsv', 'log', 'json', 'xml', 'yaml', 'yml', 'html', 'htm'] as const
const EXTENSIONS: Record<Exclude<FileKind, 'any'>, readonly string[]> = {
  pdf: ['pdf'],
  document: ['pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'md', 'pages', 'epub'],
  spreadsheet: ['xlsx', 'xls', 'ods', 'csv', 'tsv', 'numbers'],
  presentation: ['pptx', 'ppt', 'odp', 'key'],
  picture: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'avif'],
  video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'],
  music: ['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'],
  model: ['stl', 'obj', 'glb', 'gltf', 'ply', 'step', 'stp', '3mf', 'fcstd', 'blend', 'dxf']
}
/** What may be opened. Anything that can run or change the computer isn't here, macros included. */
export const OPENABLE: ReadonlySet<string> = new Set([...Object.values(EXTENSIONS).flat().filter((entry) => entry !== 'blend'), 'log', 'json', 'xml', 'yaml', 'yml', 'zip', 'gcode'])
export const extensionOf = (name: string): string => /[^.]\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? ''
export const isOfKind = (name: string, kind: FileKind): boolean => kind === 'any' || EXTENSIONS[kind].includes(extensionOf(name))
export const isReadable = (name: string): boolean => READABLE.some((entry) => entry === extensionOf(name))

const KIND_WORDS: [RegExp, FileKind][] = [
  [/\bpdfs?\b/i, 'pdf'],
  [/\b(?:spread ?sheets?|excel files?|tables?)\b/i, 'spreadsheet'],
  [/\b(?:presentations?|slides?|slide decks?|powerpoints?)\b/i, 'presentation'],
  [/\b(?:pictures?|photos?|images?|screenshots?)\b/i, 'picture'],
  [/\b(?:videos?|movies?)\b/i, 'video'],
  [/\b(?:songs?|music|audio)\b/i, 'music'],
  [/\b(?:3d models?|3d files?|cad files?|stls?|step files?)\b/i, 'model'],
  [/\b(?:documents?|docs?|letters?)\b/i, 'document'],
  [/\bfiles?\b/i, 'any']
]
const FILE_NAME = /[^\s"“”/\\][^"“”/\\]*\.(?:pdf|docx?|odt|pptx?|odp|xlsx?|ods|txt|md|csv|tsv|rtf|log|jpe?g|png|stl|obj|glb|step|stp|3mf|zip|mp[34])\b/i
const ADDRESS = /^(?:https?:\/\/\S+|(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|app|ai|co|uk|de|fr|nl|eu|ch|at|es|it|se|no|dk|pl|ca|au|us|in|jp|info|edu|gov|tv|me|xyz|tech|cloud|wiki)(?:\.[a-z]{2})?(?:[/?#]\S*)?)$/i
const PROJECT_PARTS = ['Models', 'Drawings', 'Exports', 'Notes']

const strip = (message: string): string =>
  message.trim().replace(/\s+/g, ' ')
    .replace(/^(?:(?:hey|ok|okay)[ ,]+)?jay[\s,:.!]+/i, '')
    .replace(/^(?:please[ ,]+|(?:can|could|will|would) you(?: please)? |i(?:’|')?d like you to |i want you to )/i, '')
    .replace(/(?:,? (?:please|for me|thanks|thank you))+[.!?]*$/i, '')
    .replace(/[.!?]+$/, '')
    .trim()
const unquote = (name: string): string => name.replace(/^["“'‘](.+)["”'’]$/, '$1').trim()
const bare = (name: string): string => unquote(name).replace(/^(?:the|my|a|an|our)\s+/i, '').trim()

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const UNITS: Record<string, number> = { minute: 1, min: 1, hour: 60, hr: 60, day: 1440, week: 10_080 }
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45, 'half an': 0.5 }
const NUMBER = `\\d+(?:\\.\\d+)?|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join('|')}`
const CLOCK = '(?:at |by |around )?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?(?: o(?:’|\')?clock)?|(?:at )?(noon|midday|midnight)'

const pad = (value: number): string => String(value).padStart(2, '0')
/** Local time, the way steps carry it. */
export const localTime = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`

interface When {
  at?: string
  minutes?: number
  repeat?: Repeat
}

/** "In ten minutes", "tomorrow at 9", "every Monday at 8 am". Null when any word is left over. */
export function readWhen(words: string, now: Date): When | null {
  let rest = words.trim().toLowerCase()
  const span = new RegExp(`^in (${NUMBER}) ?(minute|min|hour|hr|day|week)s?(?: from now)?$`).exec(rest)
  if (span?.[1] && span[2]) {
    const minutes = Math.round((NUMBERS[span[1]] ?? Number(span[1])) * (UNITS[span[2]] ?? 1))
    return minutes >= 1 ? { minutes } : null
  }
  const later = new RegExp(`^in (${NUMBER}) ?(day|week)s? (at .+)$`).exec(rest)
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (later?.[1] && later[2] ? (NUMBERS[later[1]] ?? Number(later[1])) * (later[2] === 'week' ? 7 : 1) : 0))
  if (later?.[3]) rest = later[3]
  let repeat: Repeat = 'never'
  let dayIsFixed = later !== null
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const found = pattern.exec(rest)
    if (found) rest = `${rest.slice(0, found.index)} ${rest.slice(found.index + found[0].length)}`.replace(/\s+/g, ' ').trim()
    return found
  }
  if (take(/\b(?:every day|daily|each day)\b/)) repeat = 'daily'
  else if (take(/\b(?:every weekday|on weekdays|weekdays)\b/)) repeat = 'weekdays'
  const weekday = take(new RegExp(`\\b(every |each |next |on |this )?(${DAYS.join('|')})s?\\b`))
  let part = take(/\b(?:in the )?(morning|afternoon|evening)\b/)?.[1]
  if (take(/\btonight\b/)) part = 'night'
  if (take(/\btomorrow\b/)) {
    date.setDate(date.getDate() + 1)
    dayIsFixed = true
  } else if (take(/\btoday\b/) || part === 'night') dayIsFixed = true
  if (weekday?.[2]) {
    if (/every|each/.test(weekday[1] ?? '')) repeat = 'weekly'
    date.setDate(date.getDate() + ((DAYS.indexOf(weekday[2]) - now.getDay() + 7) % 7 || 7))
  }
  const clock = rest ? new RegExp(`^(?:${CLOCK})$`).exec(rest) : null
  if (rest && !clock) return null
  let hour = { morning: 9, afternoon: 14, evening: 19, night: 20 }[part ?? 'morning'] ?? 9
  let minute = 0
  if (clock?.[4]) hour = clock[4] === 'midnight' ? 0 : 12
  else if (clock?.[1]) {
    hour = Number(clock[1])
    minute = Number(clock[2] ?? 0)
    const half = clock[3]?.charAt(0)
    if (hour > 23 || minute > 59 || (half && (hour > 12 || hour === 0))) return null
    if (half === 'p' && hour < 12) hour += 12
    else if (half === 'a' && hour === 12) hour = 0
    else if (!half && hour < 12 && (part === 'evening' || part === 'afternoon' || part === 'night')) hour += 12
  } else if (!dayIsFixed && !weekday && !part && repeat === 'never') return null
  date.setHours(hour, minute)
  if (date <= now && !dayIsFixed && !weekday) {
    // "At 5" said in the afternoon means 17:00, or else the next day.
    if (clock?.[1] && !clock[3] && hour < 12 && !part && repeat === 'never') date.setHours(hour + 12)
    if (date <= now) date.setDate(date.getDate() + 1)
  }
  if (repeat === 'weekdays') while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1)
  return { at: localTime(date), ...(repeat === 'never' ? {} : { repeat }) }
}

function readReminder(text: string, now: Date): Step | null {
  const found = /^(?:remind me|set (?:me )?a reminder|set up a reminder|create a reminder|add a reminder)\b[ ,:]*(.+)$/i.exec(text)
  const rest = found?.[1]?.trim()
  if (!rest) return null
  const words = rest.split(' ')
  // The time stands at the start or at the end. The longest one that makes sense wins.
  for (let count = Math.min(words.length - 1, 9); count > 0; count--) {
    const [start, end] = [words.slice(0, count).join(' '), words.slice(-count).join(' ')]
    const choices: [string, string][] = [[start.replace(/^for /i, '').replace(/,$/, ''), words.slice(count).join(' ')], [end.replace(/^for /i, ''), words.slice(0, -count).join(' ').replace(/,$/, '')]]
    for (const [time, what] of choices) {
      const when = readWhen(time, now)
      const clean = what.replace(/^(?:to|that|about)\s+/i, '').trim()
      if (when && clean && !/^(?:in|at|on|every)$/i.test(clean)) return { do: 'set_reminder', text: clean.charAt(0).toUpperCase() + clean.slice(1), ...when }
    }
  }
  return null
}

/** Whether JAY may say "I can't find that", or should rather let a model have a look. */
export interface Heard {
  steps: Step[]
  sure: boolean
}

const only = (step: Step, sure = true): Heard => ({ steps: [step], sure })

/** The whole sentence has to fit, or ordinary questions would be swallowed. */
export function readComputerRequest(message: string, now: Date): Heard | null {
  const text = strip(message)
  if (!text || text.length > 300 || message.includes('```')) return null

  const reminder = readReminder(text, now)
  if (reminder) return only(reminder)

  const web = /^(?:(?:search|look) (?:the web|the internet|online|on the web) for|search for (?=.+ (?:online|on the web|on the internet)$)|google|web search(?: for)?|look up(?=.+ (?:online|on the web|on the internet)$)) ?(.+)$/i.exec(text)
  if (web?.[1]) return only({ do: 'search_web', words: unquote(web[1].replace(/ (?:online|on the (?:web|internet))$/i, '')) })

  const folder = /^(?:create|make|add|set up|start) (?:me )?(?:a |an )?(?:new )?(project )?folder (?:called |named |for (?:the |my )?(?:project )?)?(.+?)(?: (?:in|inside|under) (?:the |my )?(.+?)(?: folder)?)?$/i.exec(text)
  if (folder?.[2]) {
    return only({ do: 'create_folder', name: unquote(folder[2]), ...(folder[3] ? { inside: unquote(folder[3]) } : {}), ...(folder[1] ? { parts: PROJECT_PARTS } : {}) })
  }

  const rename = /^rename (.+?\.[a-z0-9]{1,8}["”]?) (?:to|as|into) (.+)$/i.exec(text)
  if (rename?.[1] && rename[2]) return only({ do: 'rename_file', file: bare(rename[1]), name: unquote(rename[2]) })
  const move = /^(?:move|put) (.+?\.[a-z0-9]{1,8}["”]?) (?:to|into|in) (?:the |my )?(.+?)(?: folder)?$/i.exec(text)
  if (move?.[1] && move[2]) return only({ do: 'move_file', file: bare(move[1]), to: unquote(move[2]) })

  const show = /^(?:show|reveal) (?:me )?(.+) in (?:the |its )?(?:folder|finder|explorer|file manager)$/i.exec(text)
  if (show?.[1]) return only({ do: 'show_file', file: bare(show[1]) })

  const visit = /^(?:go to|visit|browse to|open)(?: up)? (?:the )?(?:web ?site |web ?page |site )?(\S+)(?: in (?:the|my) browser)?$/i.exec(text)
  if (visit?.[1] && ADDRESS.test(visit[1]) && !(FILE_NAME.test(visit[1]) && !visit[1].includes('/'))) return only({ do: 'open_website', address: visit[1] })

  const open = /^(open|launch|start|run|fire up)(?: up)? (.+)$/i.exec(text)
  if (open?.[1] && open[2]) {
    const what = open[2].replace(/ (?:app|application|program)$/i, '')
    if (FILE_NAME.test(what) || /\b(?:file|document|pdf|spreadsheet|presentation|photo|picture)$/i.test(what)) return only({ do: 'open_file', file: bare(what) }, FILE_NAME.test(what))
    // "Run the tests" is for a model, unless there is a program with that name.
    if (what.split(' ').length <= 5 && !/ and | then |,/i.test(what)) return only({ do: 'open_app', app: bare(what) }, what !== open[2] || (/^(?:open|launch)$/i.test(open[1]) && bare(what) === what && what.split(' ').length <= 3))
    return null
  }

  const find = /^(?:find|search(?: for)?|look for|locate|show me|list|where(?:’|'| i)s|where are|do i have)(?: all)?(?: of)? (.+)$/i.exec(text)
  const kindFound = find?.[1] ? KIND_WORDS.find(([pattern]) => pattern.test(find[1] ?? '')) : undefined
  if (find?.[1] && (kindFound || FILE_NAME.test(find[1]) || / on (?:my|this) computer$/i.test(find[1]))) {
    // "Show me a picture of a cat" asks for something new.
    if (/^(?:show me|list|find) (?:a|an|some) /i.test(text)) return null
    const words = find[1]
      .replace(/ (?:on|in) (?:my|this) (?:computer|files|folders)$/i, '')
      .replace(FILE_NAME.test(find[1]) ? /$^/ : (kindFound?.[0] ?? /$^/), ' ')
      .replace(/\b(?:files?|documents?)\b/gi, ' ')
      .replace(/\b(?:the|my|all|called|named|about|with|containing|from|for|of|that|is|are|a|an|in)\b/gi, ' ')
      .replace(/["“”'‘’?]/g, '').replace(/\s+/g, ' ').trim()
    return only({ do: 'find_files', kind: kindFound?.[1] ?? 'any', ...(words ? { words } : {}) })
  }

  const read = /^(?:read|summari[sz]e|analy[sz]e|review|go through|check|explain|look at|translate|tell me about|give me (?:a|the) (?:summary|overview|key points) of) (?:me )?(.+)$/i.exec(text)
  const named = FILE_NAME.exec(text.replace(/^.*?\b(?:read|summari[sz]e|analy[sz]e|review|through|check|explain|at|translate|about|of|does|in|from|according to|is)\b (?=.*\.)/i, ''))
  if (named) return only({ do: 'read_file', file: bare(named[0]) }, false)
  if (read?.[1] && /\b(?:pdf|document|spreadsheet|presentation|file)$/i.test(read[1]) && !/^(?:this|that|it|these)\b/i.test(read[1])) {
    return only({ do: 'read_file', file: bare(read[1]) }, false)
  }
  return null
}

const DOES = /\b(?:open|launch|start|find|locate|search|look for|look up|go to|visit|read|summari[sz]e|analy[sz]e|rename|move|sort|create|make|set up|remind|show me)\b/i
const ABOUT = /\b(?:apps?|applications?|programs?|browser|files?|folders?|documents?|pdfs?|spreadsheets?|presentations?|web ?sites?|web ?pages?|downloads|desktop|my computer|reminders?|remind me)\b/i
const QUESTION = /^(?:how|why|what(?:’|'| i)s an?|what does an?|explain|write|tell me (?:a|how|why|about)|should|which|when|is it|are there)\b/i
const CODE = /\b(?:python|javascript|typescript|java|rust|c\+\+|function|script|code|regex|sql|html|css|api|class|react)\b/i

/** Whether a model should have a look at it as a request to the computer. It can still say it is just chat. */
export function mayBeComputer(message: string): boolean {
  const text = strip(message)
  if (text.length > 600 || message.includes('```')) return false
  if (readComputerRequest(message, new Date())) return true
  return DOES.test(text) && ABOUT.test(text) && !QUESTION.test(text) && !CODE.test(text)
}

/** "Look at my screen". The window opens the choice of what to show. */
export const asksForScreen = (message: string): boolean =>
  /^(?:(?:look at|see|check|read|watch|have a look at|take a look at) (?:my|the) screen|what(?:’|'| i)s on my screen|what do you see on my screen|(?:help me|what am i looking at) .*\b(?:my|the) screen)\b/i.test(strip(message))
