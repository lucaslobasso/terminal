// Picks the audio and subtitle track to start with: what the viewer chose last time in this
// series, else the library's preference, else whatever the server suggests.

import type { AudioTrack, SubtitleTrack } from '../api/types'

export interface Language {
  code: string
  label: string
  aliases: string[]
}

export const LANGUAGES: Language[] = [
  { code: 'jpn', label: 'Japanese', aliases: ['jpn', 'ja', 'jp'] },
  { code: 'eng', label: 'English', aliases: ['eng', 'en'] },
  { code: 'spa', label: 'Spanish', aliases: ['spa', 'es'] },
  { code: 'por', label: 'Portuguese', aliases: ['por', 'pt'] },
  { code: 'fre', label: 'French', aliases: ['fre', 'fra', 'fr'] },
  { code: 'ger', label: 'German', aliases: ['ger', 'deu', 'de'] },
  { code: 'ita', label: 'Italian', aliases: ['ita', 'it'] },
  { code: 'kor', label: 'Korean', aliases: ['kor', 'ko'] },
  { code: 'chi', label: 'Chinese', aliases: ['chi', 'zho', 'zh'] },
]

/** '' = let the server decide. For subtitles, 'off' = none. */
export interface TrackPrefs {
  audio: string
  subtitles: string
}

export const NO_PREFS: TrackPrefs = { audio: '', subtitles: '' }

/** Normalises a language tag from a file ("ja", "JPN", "en-US") to a LANGUAGES code. */
export function languageCode(tag: string): string {
  const t = (tag || '').toLowerCase().split(/[-_]/)[0]
  for (const l of LANGUAGES) if (l.aliases.indexOf(t) >= 0) return l.code
  return t
}

export function languageLabel(code: string): string {
  for (const l of LANGUAGES) if (l.code === code) return l.label
  return code
}

export function pickAudio(tracks: AudioTrack[], pref: string, serverDefault: number): number {
  if (pref) {
    for (const t of tracks) if (languageCode(t.language) === pref) return t.index
  }
  for (const t of tracks) if (t.index === serverDefault) return t.index
  return tracks.length ? tracks[0].index : -1
}

const SIGNS_ONLY = /sign|song|forced|karaoke/i

/**
 * Returns the subtitle track index, or -1 for none. When the audio is already in the
 * preferred subtitle language, only a forced/signs track is wanted (foreign dialogue,
 * on-screen text), not full subtitles.
 */
export function pickSubtitle(tracks: SubtitleTrack[], pref: string, audioLanguage: string, serverDefault: number): number {
  if (pref === 'off') return -1
  if (!pref) {
    for (const t of tracks) if (t.index === serverDefault) return t.index
    return -1
  }
  const sameLang = tracks.filter((t) => languageCode(t.language) === pref)
  const signs = sameLang.filter((t) => t.isForced || SIGNS_ONLY.test(t.label))
  const full = sameLang.filter((t) => signs.indexOf(t) < 0)
  if (languageCode(audioLanguage) === pref) return signs.length ? signs[0].index : -1
  if (full.length) return full[0].index
  return signs.length ? signs[0].index : -1
}
