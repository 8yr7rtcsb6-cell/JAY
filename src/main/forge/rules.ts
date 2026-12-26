import type { Finding, MachineKind } from '@shared/forge'

interface Words {
  [letter: string]: number
}
interface Rule {
  why: string
  when?: (words: Words) => boolean
}

/**
 * Commands that switch off a protection, clear a stop, or change the machine for good. A file for one
 * job has no reason to contain them, so JAY never sends one that does.
 */
const FORBIDDEN: Record<string, Rule> = {
  M211: { why: 'switches off the limits that keep the machine inside its frame', when: ({ S }) => S === 0 },
  M564: { why: 'lets the machine move past its limits', when: ({ H, S }) => H === 0 || S === 0 },
  M221: { why: 'switches off the limits that keep the machine inside its frame', when: ({ X, Y, Z }) => X === 0 || Y === 0 || Z === 0 },
  M302: { why: 'allows pushing filament through a cold nozzle', when: ({ P, S }) => P === 1 || S === 0 },
  M570: { why: 'changes when a heater counts as faulty' },
  M562: { why: 'clears a heater fault' },
  M143: { why: 'changes the highest temperature allowed' },
  M999: { why: 'restarts the machine after an emergency stop' },
  M112: { why: 'triggers an emergency stop' },
  M581: { why: 'changes what the safety switches do' },
  M582: { why: 'changes what the safety switches do' },
  M950: { why: 'changes how the machine is wired' },
  M574: { why: 'changes the end stops' },
  M303: { why: 'tunes a heater' },
  M906: { why: 'changes the motor currents' },
  M92: { why: 'changes how far the motors move' },
  M500: { why: 'saves settings in the machine' },
  M501: { why: 'loads other settings into the machine' },
  M502: { why: 'resets the machine’s settings' },
  M504: { why: 'changes the machine’s memory' },
  M552: { why: 'changes the machine’s network' },
  M587: { why: 'changes the machine’s network' },
  M588: { why: 'changes the machine’s network' },
  M589: { why: 'changes the machine’s network' },
  M997: { why: 'replaces the machine’s firmware' },
  M28: { why: 'writes files in the machine' },
  M29: { why: 'writes files in the machine' },
  M30: { why: 'deletes files in the machine' },
  M32: { why: 'starts another file' },
  M23: { why: 'starts another file' },
  M24: { why: 'starts another file' },
  M98: { why: 'runs a program JAY can’t see' },
  M928: { why: 'writes files in the machine' }
}

/** Klipper takes commands by name. These change the machine or run something else. */
const FORBIDDEN_NAMES =
  /^(?:RUN_SHELL_COMMAND|SAVE_CONFIG|RESTART|FIRMWARE_RESTART|SET_KINEMATIC_POSITION|FORCE_MOVE|STEPPER_BUZZ|PID_CALIBRATE|SDCARD_PRINT_FILE|SDCARD_RESET_FILE|SET_TMC_\w+|DEBUG_\w+|UPDATE_DELAYED_GCODE)$/i

/** GRBL settings, and RepRapFirmware’s own little language. */
const FORBIDDEN_LINES: { test: RegExp; name: string; why: string }[] = [
  { test: /^\$/, name: '$', why: 'changes settings, homes or unlocks the machine' },
  { test: /^(?:if|elif|else|while|break|continue|abort|var|global|set|echo|skip)\b(?![A-Z]*\d)/i, name: 'a script', why: 'decides by itself what to do next' },
  { test: /^@/, name: '@', why: 'talks to the server instead of the printer' }
]

const KNOWN = new Set(
  ('G0 G1 G2 G3 G4 G10 G11 G17 G20 G21 G28 G29 G30 G32 G40 G49 G53 G54 G55 G80 G90 G91 G92 G93 G94 M0 M1 M2 M3 M4 M5 M6 M7 M8 M9 M10 M11 M17 M18 ' +
    'M73 M75 M76 M77 M82 M83 M84 M104 M105 M106 M107 M109 M110 M108 M114 M115 M116 M117 M118 M120 M121 M140 M141 M155 M190 M191 M201 M203 M204 M205 M207 M208 ' +
    'M209 M211 M220 M221 M302 M400 M412 M413 M420 M425 M486 M555 M564 M566 M568 M569 M572 M592 M593 M600 M701 M702 M862 M900 M907').split(' ')
)

export interface RuleBook {
  /** `name` is a code such as M104, or the first word of a line. */
  check: (name: string, words: Words, line: number) => void
  checkLine: (text: string, line: number) => boolean
  findings: () => Finding[]
}

export function createRuleBook(kind: MachineKind): RuleBook {
  const forbidden = new Map<string, { why: string; line: number }>()
  const unknown = new Map<string, number>()
  const refuse = (name: string, why: string, line: number): void => {
    if (!forbidden.has(name)) forbidden.set(name, { why, line })
  }
  return {
    checkLine(text, line) {
      const rule = FORBIDDEN_LINES.find(({ test }) => test.test(text))
      if (rule) refuse(rule.name, rule.why, line)
      return rule !== undefined
    },
    check(name, words, line) {
      const rule = Object.hasOwn(FORBIDDEN, name) ? FORBIDDEN[name] : undefined
      if (rule && (!rule.when || rule.when(words))) return refuse(name, rule.why, line)
      if (FORBIDDEN_NAMES.test(name)) return refuse(name, 'changes the machine or runs something JAY can’t see', line)
      if (!KNOWN.has(name.replace(/\.\d+$/, '')) && !/^T\d*$/.test(name)) unknown.set(name, (unknown.get(name) ?? 0) + 1)
    },
    findings() {
      const names = [...unknown.keys()]
      return [
        ...[...forbidden].map(([name, { why, line }]): Finding => ({ level: 'stop', text: `Line ${line} has ${name}, which ${why}.` })),
        ...(names.length > 0
          ? [
              {
                level: 'look',
                text: `JAY doesn’t know ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}. ${
                  kind === 'printer' ? 'Printers often have their own start and end commands.' : 'Look them up before you go on.'
                }`
              } satisfies Finding
            ]
          : [])
      ]
    }
  }
}
