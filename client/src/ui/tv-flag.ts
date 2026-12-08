// Wording of the "Encode unsupported" flag on detail pages: files the TVs cannot play as they
// are (api/playable.ts decides), so the server has to re-encode them for the TV.

import type { Playability } from '../api/playable'

export const ENCODE_UNSUPPORTED = 'Encode unsupported'

/** "Encode unsupported: 4 episodes (Dolby Vision only)", or '' when every file plays on the TVs. */
export function tvSummary(bad: Playability[]): string {
  if (!bad.length) return ''
  const reasons: string[] = []
  for (const p of bad) if (p.reason && reasons.indexOf(p.reason) < 0) reasons.push(p.reason)
  return ENCODE_UNSUPPORTED + ': ' + bad.length + (bad.length === 1 ? ' episode' : ' episodes')
    + (reasons.length ? ' (' + reasons.slice(0, 3).join(', ') + ')' : '')
}
