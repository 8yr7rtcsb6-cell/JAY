import type { Diagnosis, Frame, ProblemKind } from '@shared/ultron'

interface Rule {
  test: RegExp
  sure: Diagnosis['sure']
  cause: string
  advice: string
  code: boolean
}

/** The first that fits counts, so what is certain comes before what is only usual. */
const RULES: readonly Rule[] = [
  { test: /ENOSPC|no space left|disk is full|SQLITE_FULL/i, sure: 'known', cause: 'The disk is full.', advice: 'Make room on the disk. JAY saves again by itself after that.', code: false },
  { test: /EMFILE|ENFILE|too many open files/i, sure: 'known', cause: 'JAY, or this computer, has too many files open at once.', advice: 'Restart JAY. If it comes back, something in JAY doesn’t close its files.', code: true },
  { test: /EACCES|EPERM|operation not permitted|permission denied/i, sure: 'known', cause: 'The operating system didn’t let JAY use a file or a program.', advice: 'Check who owns JAY’s folder, and whether an antivirus program holds files back.', code: false },
  { test: /EBUSY|SQLITE_BUSY|database is locked/i, sure: 'known', cause: 'Another program was using the same file.', advice: 'Close backup or sync programs that work on JAY’s folder, then try again.', code: false },
  { test: /SQLITE_CORRUPT|SQLITE_NOTADB|malformed|is damaged/i, sure: 'known', cause: 'A stored file is damaged.', advice: 'Open Memory and go back to a backup. JAY keeps the damaged file next to it.', code: false },
  { test: /out of memory|\boom\b|heap limit|allocation failed|Array buffer allocation/i, sure: 'known', cause: 'JAY ran out of memory.', advice: 'Close other programs, use a smaller model, or simplify the 3D scene. If memory grows while JAY does nothing, it is a fault in JAY.', code: true },
  { test: /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|Could not reach|socket hang up/i, sure: 'known', cause: 'A service JAY talks to didn’t answer.', advice: 'Check that Ollama is running and that you are online, then try again.', code: false },
  { test: /certificate|CERT_|self.signed/i, sure: 'known', cause: 'The certificate of a website wasn’t accepted.', advice: 'Check the date and time of this computer. In a company, ask who looks after the network.', code: false },
  { test: /ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)|ERR_DLOPEN_FAILED|invalid ELF header/i, sure: 'known', cause: 'Part of JAY is missing, or was installed for another system.', advice: 'Run “npm install” in JAY’s folder, then “npm run build”.', code: false },
  { test: /webgl|context lost|\bgpu\b/i, sure: 'likely', cause: 'The graphics card or its driver stopped working for a moment.', advice: 'Update the graphics driver. In Settings, a lower 3D quality helps too.', code: false },
  { test: /is taken by another application/i, sure: 'known', cause: 'Another program already has this shortcut.', advice: 'Choose other keys under Settings, Shortcuts.', code: false },
  { test: /^Invalid |Not (?:an?|the) |Unknown (?:role|settings|action)|has to be/i, sure: 'likely', cause: 'The window asked for something in a form the main process doesn’t accept.', advice: 'The two parts of JAY don’t agree on something. That is a fault in the code.', code: true },
  { test: /(?:undefined|null) \(reading|of (?:undefined|null)|(?:undefined|null) is not an? object/i, sure: 'likely', cause: 'The code used a value that wasn’t there. Usually something hadn’t loaded yet, or a list was empty.', advice: 'A repair would handle the missing value where it comes from.', code: true },
  { test: /is not a function|is not iterable|is not a constructor/i, sure: 'likely', cause: 'The code expected another kind of value than it got.', advice: 'A repair would find where the wrong value comes from.', code: true },
  { test: /is not defined|before initialization/i, sure: 'known', cause: 'The code uses a name that doesn’t exist at that point.', advice: 'This is a fault in the code, and usually a small one.', code: true },
  { test: /Maximum call stack|too much recursion|Maximum update depth/i, sure: 'known', cause: 'Part of the code calls itself without an end.', advice: 'A repair would add the condition that ends it.', code: true },
  { test: /in JSON at|valid JSON|Unexpected end of JSON|Unexpected token/i, sure: 'known', cause: 'JAY got data that isn’t valid JSON, such as an answer that was cut off.', advice: 'If it keeps happening, the code should handle bad data at this point.', code: true },
  { test: /timed? ?out|took longer|AbortError|was aborted/i, sure: 'likely', cause: 'Something took longer than allowed and was stopped.', advice: 'Try again when the computer is less busy.', code: false },
  { test: /Rendered (?:more|fewer) hooks|Minified React error|Objects are not valid as a React child/i, sure: 'known', cause: 'A part of the window broke a rule of React.', advice: 'This is a fault in the code of that view.', code: true }
]

const BY_KIND: Partial<Record<ProblemKind, Omit<Rule, 'test'>>> = {
  'window-gone': { sure: 'unsure', cause: 'The window’s program ended without saying why. Memory and graphics drivers are the usual reasons.', advice: 'Look at the memory graph around that time. Save often until it is clear.', code: true },
  'process-gone': { sure: 'unsure', cause: 'One of JAY’s helper programs ended by itself, such as speech, documents or graphics.', advice: 'JAY starts it again when it is needed. If it keeps ending, reinstall JAY’s packages.', code: false },
  hang: { sure: 'likely', cause: 'Something kept the window busy for so long that it couldn’t react.', advice: 'If it happens with one scene or file, make that smaller. Otherwise a repair can split up the work.', code: true },
  skill: { sure: 'likely', cause: 'The fault is in the skill, not in JAY.', advice: 'The Skill Inventor can mend it. JAY’s own code stays as it is.', code: false }
}

/** Reads what an error says about itself. It is a first guess, and says how good a guess it is. */
export function diagnose({ kind, message, frames }: { kind: ProblemKind; message: string; frames: readonly Frame[] }): Diagnosis {
  const own = kind === 'skill' ? undefined : RULES.find(({ test }) => test.test(message))
  const rule = own ?? BY_KIND[kind]
  if (rule) return { sure: rule.sure, cause: rule.cause, advice: rule.advice, code: rule.code }
  const [first] = frames
  return first
    ? { sure: 'unsure', cause: `The error came from ${first.file}, line ${first.line}. Its text doesn’t say more.`, advice: 'Let JAY investigate the source around that line.', code: true }
    : { sure: 'unsure', cause: 'The error doesn’t say what caused it, or where.', advice: 'If it happens again, note what you did just before.', code: true }
}
