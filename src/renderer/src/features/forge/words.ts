import type { ForgeEntry, LinkId, MachineDraft, MachineKind, MachineState } from '@shared/forge'

export const KIND_NAMES: Record<MachineKind, string> = { printer: '3D printer', cnc: 'CNC mill', laser: 'Laser cutter', arm: 'Robotic arm' }
export const STATE_NAMES: Record<MachineState, string> = {
  offline: 'Not connected',
  idle: 'Ready',
  busy: 'Busy',
  running: 'Working',
  paused: 'Paused',
  attention: 'Needs you',
  fault: 'Stopped for safety'
}
export const EVENT_NAMES: Record<ForgeEntry['event'], string> = {
  approved: 'Start approved',
  declined: 'Start declined',
  started: 'Started',
  failed: 'Start failed',
  paused: 'Paused',
  resumed: 'Went on',
  stopped: 'Stopped'
}
/** Common sizes to begin with. The arm's is its reach. */
export const USUAL_SIZE: Record<MachineKind, [number, number, number]> = { printer: [220, 220, 250], cnc: [300, 180, 45], laser: [400, 400, 50], arm: [850, 850, 850] }

export const newMachine = (kind: MachineKind, link: LinkId, name: string): MachineDraft => {
  const [width, depth, height] = USUAL_SIZE[kind]
  return { name, kind, link, width, depth, height }
}
