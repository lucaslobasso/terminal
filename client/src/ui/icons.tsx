// Small inline icons (24x24, stroke or fill with currentColor), so they follow the text colour
// of buttons in every state without image requests.

import type { VNode } from 'preact'

function stroke(d: string): VNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  )
}

const PATHS = {
  play: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>,
  pause: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill="currentColor" /></svg>,
  restart: stroke('M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5'),
  film: stroke('M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4'),
  history: stroke('M12 7.5V12l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4.5V9H8'),
  check: stroke('M5 12.5l4.5 4.5L19 7.5'),
  undo: stroke('M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'),
  more: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2.1" fill="currentColor" /><circle cx="12" cy="12" r="2.1" fill="currentColor" /><circle cx="19" cy="12" r="2.1" fill="currentColor" /></svg>,
  gear: stroke('M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 0 1-2 1.2l-.3 2h-4l-.3-2a7.6 7.6 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7.7 7.7 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.7a7.6 7.6 0 0 1 2-1.2l.3-2h4l.3 2a7.6 7.6 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7.7 7.7 0 0 1 0 3z'),
  hide: stroke('M4 4l16 16M10.6 6.1A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.7 3.2M6.3 7.6A17 17 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9 9 0 0 0 4-.9M9.9 10a3 3 0 0 0 4.1 4.1'),
  pin: stroke('M9 4h6l-1 6 3 3v1.5H7V13l3-3zM12 14.5V20'),
  unpin: stroke('M9 4h6l-1 6 3 3v1.5H7V13l3-3zM12 14.5V20M4 4l16 16'),
  trash: stroke('M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13h9l1-13M10 10.5v6M14 10.5v6'),
  back: stroke('M15 5l-7 7 7 7'),
  user: stroke('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0'),
  minus: stroke('M5 12h14'),
  plus: stroke('M12 5v14M5 12h14'),
}

export type IconName = keyof typeof PATHS

export function Icon(props: { name: IconName }) {
  return <span class="icon">{PATHS[props.name]}</span>
}
