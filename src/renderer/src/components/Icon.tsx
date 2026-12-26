const PATHS = {
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M7 7h10v10H7z',
  plus: 'M12 5v14M5 12h14',
  history: 'M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7M4.5 4.5v4.2h4.2M12 8v4.3l2.8 1.7',
  microphone: 'M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4M6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3',
  muted: 'M9.5 9.5v2a2.5 2.5 0 0 0 4 2M14.5 10V6.5a2.5 2.5 0 0 0-4.8-1M6.5 11.5a5.5 5.5 0 0 0 8.6 4.5M17.5 11.5q0 1-.3 1.9M12 17v3M5 5l14 14',
  speaker: 'M5 9.5v5h3l4.5 4v-13L8 9.5zM15.5 9.2a4 4 0 0 1 0 5.6M18 6.8a7.4 7.4 0 0 1 0 10.4',
  speakerOff: 'M5 9.5v5h3l4.5 4v-13L8 9.5zM15.5 9.8l4.4 4.4M19.9 9.8l-4.4 4.4',
  document: 'M7 4h7l4 4v12H7zM14 4v4h4M10 12.5h5M10 16h5',
  screen: 'M4 5.5h16v10.5H4zM9 20h6M12 16v4',
  check: 'M6 12.5l4 4 8-9',
  camera: 'M4 7.5h10.5v9H4zM14.5 11l5.5-3v8l-5.5-3',
  mirror: 'M12 4v16M9 8l-5 8h5zM15 8l5 8h-5z',
  photo: 'M4 8h4l1.5-2h5L16 8h4v10.5H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  hand: 'M8 13V6.5a1.4 1.4 0 0 1 2.8 0V11V5a1.4 1.4 0 0 1 2.8 0v6V6.5a1.4 1.4 0 0 1 2.8 0V12V9a1.4 1.4 0 0 1 2.8 0v5.5a5.8 5.8 0 0 1-10.6 3.3L5 13.6a1.5 1.5 0 0 1 2.4-1.7L8 13',
  look: 'M3 12q9-11 18 0q-9 11-18 0M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  select: 'M6 4l12 7-5.2 1.5L10 18z',
  translate: 'M12 4v16M4 12h16M9.8 6.2L12 4l2.2 2.2M9.8 17.8L12 20l2.2-2.2M6.2 9.8L4 12l2.2 2.2M17.8 9.8L20 12l-2.2 2.2',
  rotate: 'M19 12a7 7 0 1 1-2.2-5.1L19 9M19 4.5V9h-4.5',
  scale: 'M5 13v6h6M19 11V5h-6M5 19L19 5',
  snap: 'M7 5v7a5 5 0 0 0 10 0V5M7 8.5h3M14 8.5h3M10 5v7a2 2 0 0 0 4 0V5M7 5h3M14 5h3',
  duplicate: 'M9 9h10v10H9zM15 9V5H5v10h4',
  group: 'M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M7.5 7.5h6v6h-6zM10.5 16.5h6v-6',
  undo: 'M8.5 5L5 8.5 8.5 12M5 8.5h8.5a5 5 0 0 1 0 10H9',
  redo: 'M15.5 5L19 8.5 15.5 12M19 8.5h-8.5a5 5 0 0 0 0 10H15',
  frame: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  play: 'M8 5.5l10.5 6.5L8 18.5z',
  pause: 'M8.5 6v12M15.5 6v12',
  toStart: 'M6.5 6v12M18 6l-8.5 6L18 18z',
  stepBack: 'M15 6.5L8 12l7 5.5zM18 7v10',
  stepOn: 'M9 6.5l7 5.5-7 5.5zM6 7v10',
  path: 'M4 17q3-11 8-11t8 11M4 17h.01M20 17h.01',
  ghosts: 'M4 9h7v7H4zM8.5 9V7h7v7h-4.5M13 7V5h7v7h-4.5',
  arrow: 'M5 19L18 6M10.5 6H18v7.5',
  outline: 'M12 4l7 4v8l-7 4-7-4V8zM5 8l7 4 7-4M12 12v8',
  graph: 'M4.5 5v14.5H20M7.5 15l3.5-5 3 3 4.5-6.5',
  panel: 'M4 5.5h16v13H4zM14.5 5.5v13',
  up: 'M7 14l5-5 5 5',
  down: 'M7 10l5 5 5-5',
  shield: 'M12 3.5l7 2.5v5.5c0 4.5-3 7.500-7 9-4-1.500-7-4.500-7-9V6zM9 12l2.200 2.200L15.200 10',
  people: 'M9 11.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3.500 18.500q0-4.500 5.500-4.500t5.500 4.500M15.500 5.800a3 3 0 0 1 0 5.400M17 14.300q3.500.700 3.500 4.200',
  pulse: 'M3.5 12.5h4l2.5-6.5 4 12 2.5-5.5h4',
  lock: 'M6.500 11h11v8.500h-11zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7',
  minimize: 'M6 12h12',
  maximize: 'M7 7h10v10H7z',
  close: 'M7 7l10 10M17 7L7 17'
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
