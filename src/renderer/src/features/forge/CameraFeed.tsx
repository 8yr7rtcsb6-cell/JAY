import { useEffect, useRef, useState } from 'react'
import type { Machine } from '@shared/forge'
import { Button } from '@/components/Button'
import { useForge } from '@/stores/forge'

const EVERY_MS = 1000

/** Draws one picture after the other for as long as it is on screen. */
function Feed({ machine }: { machine: Machine }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [problem, setProblem] = useState('')
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    let [stopped, timer] = [false, 0]
    const next = async (): Promise<void> => {
      if (!document.hidden) {
        const reply = await window.jay.forge.picture(machine.id)
        if (stopped) return
        if (!reply.ok) setProblem(reply.message)
        else {
          const image = await createImageBitmap(new Blob([reply.value])).catch(() => null)
          const canvas = canvasRef.current
          if (stopped || !canvas) return image?.close()
          if (image) {
            ;[canvas.width, canvas.height] = [image.width, image.height]
            canvas.getContext('2d')?.drawImage(image, 0, 0)
            image.close()
            setSeen(true)
          }
          setProblem(image ? '' : 'The camera’s picture can’t be read.')
        }
      }
      timer = window.setTimeout(() => void next(), EVERY_MS)
    }
    void next()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [machine.id, machine.camera.address])

  return (
    <>
      <canvas ref={canvasRef} role="img" aria-label={`Camera of ${machine.name}`} className={`max-h-96 w-full rounded-xl bg-hull object-contain ${seen ? '' : 'hidden'} ${problem ? 'opacity-40' : ''}`} />
      {problem ? (
        <p role="status" className="text-sm text-amber">
          {seen ? `This picture is old. ${problem}` : problem}
        </p>
      ) : (
        !seen && <p className="text-sm text-mute">Waiting for the first picture</p>
      )}
    </>
  )
}

/** The machine's camera. Nothing is fetched before the user allows this very address. */
export function CameraFeed({ machine }: { machine: Machine }): React.JSX.Element {
  const [address, setAddress] = useState(machine.camera.address)
  const busy = useForge((state) => state.busy)
  const { ask, run } = useForge.getState()
  const { allowed } = machine.camera

  const find = async (): Promise<void> => {
    const found = await ask('Asking the machine for its camera', window.jay.forge.findCamera(machine.id))
    if (found) setAddress(found)
  }

  return (
    <section aria-label="Camera" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h4 className="font-medium">Camera</h4>
        {allowed && (
          <Button className="py-1.5! text-sm" onClick={() => void run('Closing the camera', window.jay.forge.allowCamera(machine.id, ''))}>
            Stop showing
          </Button>
        )}
      </div>
      {allowed ? (
        <Feed machine={machine} />
      ) : (
        <>
          <p className="text-sm text-mute">
            JAY shows the picture here once you allow its address. It must be on your own network. Pictures aren’t saved, and no AI model sees them.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              aria-label="Address of the camera picture"
              value={address}
              maxLength={500}
              placeholder="http://192.168.1.40/webcam/?action=snapshot"
              onChange={(event) => setAddress(event.target.value)}
              className="field min-w-60 flex-1"
            />
            {machine.link !== 'robot' && machine.link !== 'duet' && (
              <Button disabled={busy !== null} onClick={() => void find()}>
                Find it
              </Button>
            )}
            <Button disabled={busy !== null || !address.trim()} onClick={() => void run('Opening the camera', window.jay.forge.allowCamera(machine.id, address))}>
              Allow this camera
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
