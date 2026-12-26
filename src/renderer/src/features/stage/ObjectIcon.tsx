import type { ObjectKind } from '@shared/scene'

const PATHS: Record<ObjectKind, string> = {
  box: 'M12 4l7 4v8l-7 4-7-4V8zM5 8l7 4 7-4M12 12v8',
  sphere: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  cylinder: 'M6 7v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7M12 9.5c3.3 0 6-1.1 6-2.5s-2.7-2.5-6-2.5S6 5.6 6 7s2.7 2.5 6 2.5',
  cone: 'M12 4L5.5 17M12 4l6.5 13M12 19.5c3.6 0 6.5-1.1 6.5-2.5s-2.9-2.5-6.5-2.5S5.5 15.6 5.5 17s2.9 2.5 6.5 2.5',
  pyramid: 'M12 4L4 16l7 4 9-5zM12 4l-1 16',
  wedge: 'M4 18l10 2.5V7zM14 7l6-2.5V16l-6 4.5M4 18l10-5.5',
  prism: 'M8 4h8l4 3-4 3H8L4 7zM4 7v10l4 3h8l4-3V7M8 10v10M16 10v10',
  dome: 'M4 15a8 8 0 0 1 16 0c0 1.7-3.6 3-8 3s-8-1.3-8-3c0-1.4 3.6-2.5 8-2.5s8 1.1 8 2.5',
  lamp: 'M9.5 16a5.5 5.5 0 1 1 5 0v2h-5zM10 20.5h4M12 2v1M3.5 11h-1M21.5 11h-1M5.8 4.8L5 4M18.2 4.8L19 4',
  mesh: 'M12 3.5l7.5 4.3v8.4L12 20.5l-7.5-4.3V7.8zM4.5 7.8L12 12l7.5-4.2M12 12v8.5M4.5 16.2L12 12l7.5 4.2',
  group: 'M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M7.5 7.5h6v6h-6zM10.5 16.5h6v-6',
  capsule: 'M12 3.5a4.5 4.5 0 0 1 4.5 4.5v8a4.5 4.5 0 0 1-9 0V8A4.5 4.5 0 0 1 12 3.5M7.5 8.5c0 1.2 2 2 4.5 2s4.5-.8 4.5-2',
  torus: 'M12 17.5c4.7 0 8.5-2.5 8.5-5.5S16.7 6.5 12 6.5 3.5 9 3.5 12s3.8 5.5 8.5 5.5M8.5 11.5c.5 1 1.9 1.7 3.5 1.7s3-.7 3.5-1.7',
  tube: 'M6 7v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7M12 9.5c3.3 0 6-1.1 6-2.5s-2.7-2.5-6-2.5S6 5.6 6 7s2.7 2.5 6 2.5M12 8c1.7 0 3-.45 3-1s-1.3-1-3-1-3 .45-3 1 1.3 1 3 1',
  gear: 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12M12 6V3.5M12 20.5V18M6 12H3.5M20.5 12H18M7.8 7.8L6 6M18 18l-1.8-1.8M7.8 16.2L6 18M18 6l-1.8 1.8'
}

export function ObjectIcon({ kind }: { kind: ObjectKind }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-7"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[kind]} />
    </svg>
  )
}
