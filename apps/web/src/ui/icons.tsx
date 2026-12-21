/** Small inline icons (24x24, stroke = currentColor). */
const base = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

export const SearchIcon = () => (
  <svg {...base}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)
export const PlusIcon = () => (
  <svg {...base}>
    <path d="M12 5v14M5 12h14" />
  </svg>
)
export const MinusIcon = () => (
  <svg {...base}>
    <path d="M5 12h14" />
  </svg>
)
export const HomeIcon = () => (
  <svg {...base}>
    <path d="M3 11 12 4l9 7" />
    <path d="M5 10v10h14V10" />
  </svg>
)
export const ChevronIcon = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg {...base} style={{ transform: dir === 'right' ? 'rotate(180deg)' : undefined }}>
    <path d="m15 6-6 6 6 6" />
  </svg>
)
export const BuildingIcon = () => (
  <svg {...base}>
    <path d="M4 21V5l8-2v18M12 8l8 2v11M3 21h18M8 9h1M8 13h1M8 17h1M15 13h1M15 17h1" />
  </svg>
)
export const CloseIcon = () => (
  <svg {...base}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
)
/** Compass needle; the parent rotates it to the camera heading. */
export const CompassIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
    <path d="M12 2 15 12H9z" fill="#d1242f" />
    <path d="M12 22 9 12h6z" fill="#8c959f" />
  </svg>
)

export const PencilIcon = () => (
  <svg {...base}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
)

export const CopyIcon = () => (
  <svg {...base}>
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
)
