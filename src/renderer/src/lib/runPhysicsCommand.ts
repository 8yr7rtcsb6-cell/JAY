import { usePhysics } from '@/stores/physics'
import { useStudio } from '@/stores/studio'
import { useUi } from '@/stores/ui'
import { readPhysicsCommand } from './physicsCommands'

/** Carries out an instruction for the sandbox while it is on screen, and returns what to say. */
export function runPhysicsCommand(text: string): string | null {
  if (useUi.getState().section !== 'physics') return null
  const command = readPhysicsCommand(text)
  if (!command) return null
  const { recording, play, pause, seek } = usePhysics.getState()
  const { physics, setPhysics } = useStudio.getState()
  if (command.do === 'gravity') {
    setPhysics({ ...physics, settings: { ...physics.settings, gravity: command.value } })
    return `Gravity is ${command.label} now.`
  }
  if (!recording) return 'There’s nothing to run yet. Open an example, or add an object.'
  if (command.do === 'play') play()
  if (command.do === 'pause') pause()
  if (command.do === 'reset') seek(0)
  return { play: 'Running.', pause: 'Paused.', reset: 'Back at the start.' }[command.do]
}
