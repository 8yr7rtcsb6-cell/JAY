import type { HandReading, Point, TrackedHand } from '@/lib/hands/types'

/** Pairs of joints that a bone connects: the palm, then the thumb and each finger. */
const BONES = [
  [0, 1], [0, 5], [5, 9], [9, 13], [13, 17], [0, 17],
  [1, 2], [2, 3], [3, 4],
  [5, 6], [6, 7], [7, 8],
  [9, 10], [10, 11], [11, 12],
  [13, 14], [14, 15], [15, 16],
  [17, 18], [18, 19], [19, 20]
] as const
const TIPS = new Set([4, 8, 12, 16, 20])

export interface Colours {
  line: string
  joint: string
  shadow: string
}

interface View {
  width: number
  height: number
  videoWidth: number
  videoHeight: number
  /** Whether the whole picture is shown, with bars beside it, or the space is filled. */
  whole: boolean
  mirrored: boolean
}

/** Where a joint is on screen, for a picture that is fitted the way the video element does it. */
export function placeOn(view: View): (point: Pick<Point, 'x' | 'y'>) => [number, number] {
  const { width, height, videoWidth, videoHeight, whole, mirrored } = view
  const fit = whole ? Math.min : Math.max
  const scale = fit(width / videoWidth, height / videoHeight)
  const left = (width - videoWidth * scale) / 2
  const top = (height - videoHeight * scale) / 2
  return ({ x, y }) => {
    const across = left + x * videoWidth * scale
    return [mirrored ? width - across : across, top + y * videoHeight * scale]
  }
}

export function drawHands(
  ctx: CanvasRenderingContext2D,
  hands: TrackedHand[],
  readings: HandReading[],
  view: View,
  colours: Colours
): void {
  ctx.clearRect(0, 0, view.width, view.height)
  ctx.lineCap = 'round'
  const place = placeOn(view)
  for (const { side, points } of hands) {
    const spots = points.map(place)
    const path = (from: number, to: number): void => {
      const [a, b] = [spots[from], spots[to]]
      if (!a || !b) return
      ctx.moveTo(...a)
      ctx.lineTo(...b)
    }
    // A dark edge keeps the lines visible on skin and on bright walls.
    for (const [width, colour] of [[6, colours.shadow], [2.5, colours.line]] as const) {
      ctx.lineWidth = width
      ctx.strokeStyle = colour
      ctx.beginPath()
      for (const [from, to] of BONES) path(from, to)
      ctx.stroke()
    }
    const pinching = readings.find((reading) => reading.side === side)?.pose === 'pinch'
    spots.forEach(([x, y], id) => {
      const held = pinching && (id === 4 || id === 8)
      ctx.beginPath()
      ctx.arc(x, y, held ? 8 : TIPS.has(id) ? 5 : 3, 0, Math.PI * 2)
      ctx.fillStyle = held ? colours.line : colours.joint
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = colours.shadow
      ctx.stroke()
    })
  }
}
