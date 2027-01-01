import { Vector3 } from 'three'
import { Refusal } from '@shared/fields'
import type { SceneObject } from '@shared/scene'
import { parseCommands, type Command } from '@shared/workspace'
import { boxOf } from '@/features/stage/bounds'
import { isShape, labelOf } from '@/features/stage/objects'
import { reveal, viewAxes } from '@/features/stage/ViewControls'
import { useAssets } from '@/stores/assets'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { readStageCommand, type Direction, type SideLength, type StageCommand, type Target } from './stageCommands'
import { isWorkspaceOpen } from './workspaceView'

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Finds what a spoken name means: exactly, without its number, or as part of a longer name. */
export function findByName<T extends { name: string }>(things: T[], spoken: string): T | undefined {
  const wanted = plain(spoken)
  if (!wanted) return undefined
  return (
    things.find(({ name }) => plain(name) === wanted) ??
    things.findLast(({ name }) => plain(name).replace(/ \d+$/, '') === wanted) ??
    things.find(({ name }) => ` ${plain(name)} `.includes(` ${wanted} `))
  )
}

const KINDS: Record<string, string> = { cube: 'box', ball: 'sphere', pipe: 'tube', cog: 'gear', donut: 'torus', ring: 'torus', ramp: 'wedge' }

function findObject(objects: SceneObject[], name: string): SceneObject | undefined {
  const wanted = plain(name)
  return (
    findByName(objects, name) ??
    // "The cube" is a box for JAY.
    objects.findLast(({ kind }) => isShape(kind) && (plain(labelOf(kind)) === wanted || kind === (KINDS[wanted] ?? wanted)))
  )
}

const topOf = (objects: SceneObject[]): string[] => objects.filter(({ parentId }) => parentId === null).map(({ id }) => id)

/** Commands that are about several objects, so without a selection they mean all of them. */
const ABOUT_ALL = ['assemble', 'explode', 'collapse', 'arrange']

function idsFor(command: Exclude<StageCommand, { do: 'create' | 'add' | 'undo' | 'redo' }>, target: Target): string[] {
  const { objects, selectedIds } = useStudio.getState()
  const top = topOf(objects)
  if (target.type === 'all') return top
  if (target.type === 'it') {
    if (selectedIds.length > 0) return selectedIds
    // With a single object there is no doubt what "it" is.
    return top.length === 1 || ABOUT_ALL.includes(command.do) ? top : []
  }
  // "This cylinder" is the selected one, however many there are.
  const picked = findObject(objects.filter(({ id }) => selectedIds.includes(id)), target.name)
  const found = picked ?? findObject(objects, target.name)
  return found ? [found.id] : []
}

function wayOf(direction: Direction): Vector3 {
  const { right, away } = viewAxes()
  switch (direction) {
    case 'left':
      return right.negate()
    case 'right':
      return right
    case 'up':
      return new Vector3(0, 1, 0)
    case 'down':
      return new Vector3(0, -1, 0)
    case 'back':
      return away
    case 'forward':
      return away.negate()
  }
}

const SAID: Record<Direction, string> = {
  left: 'to the left',
  right: 'to the right',
  up: 'up',
  down: 'down',
  back: 'back',
  forward: 'closer'
}
const tidy = (value: number): string => String(Math.round(value * 10) / 10)

/** "Long" is the longer side on the floor, and "across" is both of them. */
function sidesOf(id: string, sides: SideLength[]): Partial<Command<'resize'>> {
  const { x, y, z } = boxOf(useStudio.getState().objects, [id]).getSize(new Vector3())
  const now = { width: x, height: y, depth: z }
  const result: Partial<Record<keyof typeof now, number>> = {}
  for (const { side, length, change } of sides) {
    const names = side === 'across' ? (['width', 'depth'] as const) : side === 'long' ? ([x >= z ? 'width' : 'depth'] as const) : ([side] as const)
    for (const name of names) result[name] = change ? now[name] + change * length : length
  }
  return result
}

/** Runs commands through the same check that an AI model's commands go through. */
export function runInWorkspace(commands: unknown, refs?: ReadonlyMap<string, string>, answers?: string): string {
  const studio = useStudio.getState()
  const known = refs ?? new Map(studio.objects.map(({ id }) => [id, id]))
  const before = new Map(studio.objects.map((object) => [object.id, object]))
  const report = studio.run(parseCommands(commands), known, answers)
  const { objects, selectedIds } = useStudio.getState()
  // Painting or selecting leaves the view alone. An exploded view changes the parts, not the group.
  const moved = objects.filter((object) => {
    const old = before.get(object.id)
    return !old || old.position !== object.position || old.scale !== object.scale || old.rotation !== object.rotation
  })
  if (moved.length > 0) reveal([...selectedIds, ...moved.map(({ id }) => id)])
  return report
}

async function add(name: string): Promise<string | null> {
  const asset = findByName(useAssets.getState().assets, name)
  if (!asset) return null
  const added = await useAssets.getState().addToScene(asset.id)
  return added ? `Added ${asset.name}.` : `I couldn’t open ${asset.name}. Assets shows why.`
}

function change(command: Exclude<StageCommand, { do: 'create' | 'add' | 'undo' | 'redo' }>): string | null {
  const studio = useStudio.getState()
  const { objects } = studio
  if (command.target === null) {
    if (objects.length === 0) return null
    studio.select(null)
    return 'Nothing is selected now.'
  }

  const what = idsFor(command, command.target)
  if (what.length === 0) {
    // "Copy that" may well be about something JAY said.
    const isAbout3D = ['move', 'turn', 'resize', 'size', 'paint', 'ground', 'assemble', 'explode'].includes(command.do)
    if (command.target.type === 'name' || !isAbout3D) return null
    return objects.length === 0 ? 'The workspace is still empty.' : 'Select an object first, or say its name.'
  }
  const [first] = objects.filter(({ id }) => what.includes(id))
  const name = what.length === 1 && first ? first.name : `${what.length} objects`

  switch (command.do) {
    case 'select':
      return runInWorkspace([{ do: 'select', what }])
    case 'move': {
      const distance = command.distance ?? Math.max(10, studio.gridStep)
      const { x: dx, y: dy, z: dz } = wayOf(command.direction).multiplyScalar(distance)
      runInWorkspace([{ do: 'move', what, dx, dy, dz }])
      return `Moved ${name} ${tidy(distance)} mm ${SAID[command.direction]}.`
    }
    case 'turn':
      return runInWorkspace([{ do: 'turn', what, axis: command.axis, degrees: command.degrees }])
    case 'resize':
      return runInWorkspace([{ do: 'resize', what, factor: command.factor }])
    case 'size':
      return runInWorkspace(what.map((id) => ({ do: 'resize', what: [id], ...sidesOf(id, command.sides) })))
    case 'paint':
      runInWorkspace([{ do: 'paint', what, ...command.look }])
      return `${name} ${what.length === 1 ? 'is' : 'are'} ${command.label} now.`
    case 'arrange':
      return runInWorkspace([{ do: 'arrange', what, layout: command.layout, ...(command.gap === null ? {} : { gap: command.gap }) }])
    case 'duplicate':
      return runInWorkspace([{ do: 'copy', what }])
    case 'remove':
      return `${runInWorkspace([{ do: 'delete', what }])} Say undo to bring it back.`
    case 'ground':
    case 'group':
    case 'ungroup':
    case 'assemble':
    case 'explode':
    case 'collapse':
      return runInWorkspace([{ do: command.do, what }])
  }
}

async function carryOut(command: StageCommand): Promise<string | null> {
  const studio = useStudio.getState()
  switch (command.do) {
    case 'add':
      return add(command.name)
    case 'create': {
      const { count, layout, object } = command
      if (count > 50) return 'I can make up to 50 at once.'
      const made = Array.from({ length: count }, () => ({ do: 'create', ...object }))
      return runInWorkspace([...made, ...(layout && count > 1 ? [{ do: 'arrange', what: ['new'], layout }] : [])])
    }
    case 'undo':
      if (studio.past.length === 0) return 'There’s nothing to undo.'
      studio.undo()
      return 'Undone.'
    case 'redo':
      if (studio.future.length === 0) return 'There’s nothing to redo.'
      studio.redo()
      return 'Done again.'
    default:
      return change(command)
  }
}

/** What to tell people when a command was refused. Any other failure is a fault. */
export function explainRefusal(error: unknown): string {
  if (!(error instanceof Refusal)) throw error
  return `I changed nothing. ${error.message.replace(/^Command \d+: /, '')}.`
}

/**
 * Carries out a plain instruction for the 3D workspace without an AI model, and
 * returns what to say. Null when it isn't one, or when it names something that isn't there. Then
 * the AI gets it.
 */
export async function runStageCommand(text: string): Promise<string | null> {
  const command = readStageCommand(text)
  if (!command) return null
  if (!isWorkspaceOpen()) {
    // "Create a metal sphere" can't mean anything else, except where things are also made of shapes.
    const { section, go } = useUi.getState()
    if (command.do !== 'create' || section === 'cad' || section === 'forge') return null
    go('studio')
  }
  try {
    return await carryOut(command)
  } catch (error) {
    return explainRefusal(error)
  }
}
