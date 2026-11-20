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

/** A circular arrow around a small "10": back (`dir` -1) or forward (1) ten seconds. */
function jump10(dir: number): VNode {
  const ring = dir < 0 ? 'M4 13a8 8 0 1 0 8-8M14.5 2.5L12 5l2.5 2.5' : 'M20 13a8 8 0 1 1-8-8M9.5 2.5L12 5l-2.5 2.5'
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={ring} fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <path
        d="M8.9 11l1.6-1.2v6.4M14.6 9.8c-1.1 0-1.7 1.2-1.7 3.2s.6 3.2 1.7 3.2 1.7-1.2 1.7-3.2-.6-3.2-1.7-3.2z"
        fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
      />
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
  close: stroke('M6 6l12 12M18 6L6 18'),
  search: stroke('M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20'),
  up: stroke('M5 15l7-7 7 7'),
  down: stroke('M5 9l7 7 7-7'),
  right: stroke('M9 5l7 7-7 7'),
  alert: stroke('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5.5M12 16.5v.01'),
  // Player controls.
  replay10: jump10(-1),
  forward10: jump10(1),
  skip: stroke('M5 6l6 6-6 6M12.5 6l6 6-6 6'),
  'skip-next': <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 5v14l10.5-7z" fill="currentColor" /><path d="M18.5 5.5v13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg>,
  audio: stroke('M4 18v-6a8 8 0 0 1 16 0v6M4 14h3v6H5.5A1.5 1.5 0 0 1 4 18.5zM20 14h-3v6h1.5a1.5 1.5 0 0 0 1.5-1.5z'),
  subtitles: stroke('M3.5 5.5h17v13h-17zM7 11.5h3.5M13.5 11.5H17M7 15h6.5'),
  /** A pennant: the start of a range (the intro). */
  'mark-intro': stroke('M6 21V4M6 4.5h11.5l-3 4 3 4H6'),
  /** A chequered flag: the end of the show (the credits). */
  'mark-credits': (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 21V4M6 4.5h12.5v8.5H6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M6 4.5h4.2v4.25H6zM14.3 4.5h4.2v4.25h-4.2zM10.2 8.75h4.2V13h-4.2z" fill="currentColor" />
    </svg>
  ),
  fullscreen: stroke('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
  'fullscreen-exit': stroke('M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5'),
}

export type IconName = keyof typeof PATHS

export function Icon(props: { name: IconName; class?: string }) {
  return <span class={'icon' + (props.class ? ' ' + props.class : '')}>{PATHS[props.name]}</span>
}
