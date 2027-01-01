import { useEffect, useState } from 'react'
import type { MediaProgress } from '@shared/media'
import { Button } from '@/components/Button'
import { Bar } from './Bar'
import { formatTime } from './time'
import { useInView } from './useInView'

/** Before this much is done, a guess at the time left would be worth nothing. */
const ENOUGH = 0.25

export function Making({ progress }: { progress: MediaProgress }): React.JSX.Element {
  const ref = useInView<HTMLElement>()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const { request, startedAt, done, doing, part, parts } = progress
  const spent = (now - startedAt) / 1000
  const words = { starting: 'Getting ready', drawing: request.kind === 'picture' ? 'Drawing' : 'Filming', finishing: 'Finishing' }[doing]
  return (
    <section ref={ref} aria-label="Being made" className="mb-5 flex items-center gap-4 rounded-xl border border-line bg-hull p-4">
      <div className="min-w-0 flex-1">
        <p className="truncate">{request.prompt}</p>
        <p className="mt-0.5 mb-2 text-sm text-mute tabular-nums">
          {words}
          {parts > 1 ? `, part ${part} of ${parts}` : ''}. {formatTime(spent)} so far{done >= ENOUGH && doing === 'drawing' ? `, about ${formatTime((spent / done) * (1 - done))} left` : ''}.
        </p>
        <Bar label="Progress" done={done} />
      </div>
      <Button onClick={() => void window.jay.media.cancel()}>Stop</Button>
    </section>
  )
}
