/** Eigene Symbole, 24er-Raster. */
const PATHS = {
  play: <path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none" />,
  pause: <path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor" stroke="none" />,
  next: <path d="M6 5.6v12.8L15 12zM16 5.6h2.2v12.8H16z" fill="currentColor" stroke="none" />,
  previous: <path d="M18 5.6v12.8L9 12zM5.8 5.6H8v12.8H5.8z" fill="currentColor" stroke="none" />,
  shuffle: <path d="M4 7h3.2c1.6 0 2.6.7 3.5 2l2.6 4c.9 1.3 1.9 2 3.5 2H20M4 17h3.2c1.5 0 2.5-.6 3.3-1.8M13.4 8.8C14.2 7.6 15.2 7 16.8 7H20M17.4 4.4 20 7l-2.6 2.6M17.4 14.4 20 17l-2.6 2.6" />,
  repeat: <path d="M4.5 11V9.5A2.5 2.5 0 0 1 7 7h12M16.4 4.4 19 7l-2.6 2.6M19.5 13v1.5A2.5 2.5 0 0 1 17 17H5M7.6 14.4 5 17l2.6 2.6" />,
  volume: <path d="M4.5 9.6v4.8h3.2l4.3 3.6V6L7.7 9.6zM15.4 9a4.2 4.2 0 0 1 0 6M17.8 6.6a7.6 7.6 0 0 1 0 10.8" />,
  muted: <path d="M4.5 9.6v4.8h3.2l4.3 3.6V6L7.7 9.6zM16 9.8l4.4 4.4M20.4 9.8 16 14.2" />,
  environment: (
    <g>
      <circle cx="9.4" cy="8.6" r="3.1" />
      <path d="M9.4 2.9v1.2M4 8.6H2.8M5.6 4.8l-.9-.9M13.2 4.8l.9-.9M8.4 19.4h8.7a3.4 3.4 0 0 0 .3-6.8 4.7 4.7 0 0 0-9-.4 3.7 3.7 0 0 0 0 7.2z" />
    </g>
  ),
  music: (
    <g>
      <rect x="3.6" y="4.4" width="11.6" height="15.2" rx="1" />
      <path d="M15.2 6.6a6 6 0 0 1 0 10.8" />
      <circle cx="15.2" cy="12" r="1" fill="currentColor" stroke="none" />
    </g>
  ),
  record: (
    <g>
      <circle cx="12" cy="13.4" r="6.6" />
      <circle cx="12" cy="13.4" r="1.7" fill="currentColor" stroke="none" />
      <path d="M4.4 6.6A10.4 10.4 0 0 1 19 6M19.4 2.8V6.2H16" />
    </g>
  ),
  settings: (
    <g>
      <path d="M4 7h9.5M17.5 7H20M4 17h2.5M10.5 17H20" />
      <circle cx="15.5" cy="7" r="2" />
      <circle cx="8.5" cy="17" r="2" />
    </g>
  ),
  fullscreen: <path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" />,
  exitFullscreen: <path d="M9 4.5V9H4.5M19.5 9H15V4.5M15 19.5V15h4.5M4.5 15H9v4.5" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  folder: <path d="M3.6 7.4c0-.8.6-1.4 1.4-1.4h4l2 2.2h8c.8 0 1.4.6 1.4 1.4V17c0 .8-.6 1.4-1.4 1.4H5c-.8 0-1.4-.6-1.4-1.4z" />,
  refresh: <path d="M19 12a7 7 0 1 1-2.2-5.1M17.4 3.6v3.6h-3.6" />,
  external: <path d="M10 5.5H5.5v13h13V14M13.5 5h5.5v5.5M19 5l-8 8" />,
  device: <path d="M4 5.5h16v10.4H4zM9 19h6" />,
  check: <path d="m5.5 12.5 4 4 9-9.5" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
