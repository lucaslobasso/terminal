// Picks the audio and subtitle track to start with: what the viewer chose last time in this
// series, else the library's preference, else English (CC/SDH first).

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

/** The subtitle language when neither the viewer nor the library says anything. */
export const DEFAULT_SUBTITLES = 'eng'

export const NO_PREFS: TrackPrefs = { audio: '', subtitles: '' }

/** What the viewer picked by hand for a series (saved on this device). */
export interface TrackChoice extends Partial<TrackPrefs> {
  /**
   * The viewer picked a full (dialogue) track, not a signs/forced one. Without this, a
   * subtitle language that matches the audio means "signs only", so someone who turned on
   * English [SDH] for an English show would find them off again on the next episode.
   */
  subtitlesFull?: boolean
  /** The full track picked was hearing-impaired (SDH/CC). false = prefer plain tracks; unset = prefer SDH/CC. */
  subtitlesHi?: boolean
}

/**
 * More languages a file or TMDB's `original_language` (ISO 639-1) can name, not offered as a
 * library preference: 639-1 and 639-2/B/T spellings map to one code so they compare equal.
 */
const MORE_ALIASES: { [alias: string]: string } = {
  ru: 'rus', rus: 'rus', hi: 'hin', hin: 'hin', tr: 'tur', tur: 'tur', pl: 'pol', pol: 'pol',
  nl: 'dut', nld: 'dut', dut: 'dut', sv: 'swe', swe: 'swe', da: 'dan', dan: 'dan',
  no: 'nor', nb: 'nor', nob: 'nor', nor: 'nor', fi: 'fin', fin: 'fin', th: 'tha', tha: 'tha',
  ar: 'ara', ara: 'ara', he: 'heb', heb: 'heb', id: 'ind', ind: 'ind', vi: 'vie', vie: 'vie',
  cs: 'cze', ces: 'cze', cze: 'cze', hu: 'hun', hun: 'hun', el: 'gre', ell: 'gre', gre: 'gre',
  uk: 'ukr', ukr: 'ukr', ro: 'rum', ron: 'rum', rum: 'rum', fa: 'per', fas: 'per', per: 'per',
  ta: 'tam', tam: 'tam', te: 'tel', tel: 'tel', is: 'ice', isl: 'ice', ice: 'ice',
  ca: 'cat', cat: 'cat', cn: 'chi', ms: 'may', msa: 'may', may: 'may', tl: 'tgl', tgl: 'tgl',
}

/** Normalises a language tag from a file ("ja", "JPN", "en-US") to a LANGUAGES code. */
export function languageCode(tag: string): string {
  const t = (tag || '').toLowerCase().split(/[-_]/)[0]
  for (const l of LANGUAGES) if (l.aliases.indexOf(t) >= 0) return l.code
  return MORE_ALIASES.hasOwnProperty(t) ? MORE_ALIASES[t] : t
}

/**
 * The audio language playback starts with: the viewer's own pick for this series/movie, else
 * the title's original language (TMDB), else the library's preference, else '' (the file's default).
 * A file without a track in the wanted language falls back to the file's default in pickAudio.
 */
export function startAudio(saved: TrackChoice | null, lib: TrackPrefs | null, originalLanguage: string | null): string {
  if (saved && saved.audio) return saved.audio
  if (originalLanguage) return languageCode(originalLanguage)
  return lib && lib.audio ? lib.audio : ''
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

/** A track that only carries signs, songs or forced lines, not the whole dialogue. */
export function isSignsTrack(t: SubtitleTrack): boolean {
  return t.isForced || SIGNS_ONLY.test(t.label)
}

/**
 * Returns the subtitle track index, or -1 for none. When the audio is already in the
 * preferred subtitle language, only a forced/signs track is wanted (foreign dialogue,
 * on-screen text), not full subtitles, unless `wantFull` says the viewer picked full ones.
 */
export function pickSubtitle(
  tracks: SubtitleTrack[], pref: string, audioLanguage: string, serverDefault: number, wantFull?: boolean,
  preferHi: boolean = true,
): number {
  if (pref === 'off') return -1
  if (!pref) {
    for (const t of tracks) if (t.index === serverDefault) return t.index
    return -1
  }
  const sameLang = tracks.filter((t) => languageCode(t.language) === pref)
  const signs = sameLang.filter(isSignsTrack)
  const full = sameLang.filter((t) => signs.indexOf(t) < 0)
  if (languageCode(audioLanguage) === pref && !wantFull) return signs.length ? signs[0].index : -1
  if (full.length) {
    // Hearing-impaired (SDH/CC) first unless the viewer picked a plain track before.
    for (const t of full) if (t.isHearingImpaired === preferHi) return t.index
    return full[0].index
  }
  return signs.length ? signs[0].index : -1
}

/**
 * The preferences playback starts from: the viewer's own choice for the series (or movie)
 * over the library's preference over English subtitles (CC/SDH first). A library language and the
 * English default always mean full dialogue subtitles; only a hand-picked signs track stays signs-only.
 *
 * Choices saved before `subtitlesFull` existed carry only the language. Someone who picked
 * that language by hand wanted subtitles, so when the file has no signs/forced track in it
 * (the signs-only rule would then show nothing at all), the full track is meant.
 */
export function effectivePrefs(
  saved: TrackChoice | null, lib: TrackPrefs | null, subtitles: SubtitleTrack[],
): TrackChoice {
  const base = lib || NO_PREFS
  const own = saved && saved.subtitles ? saved.subtitles : ''
  let full = false
  if (own && own !== 'off') {
    if (saved && typeof saved.subtitlesFull === 'boolean') full = saved.subtitlesFull
    else full = !subtitles.some((t) => languageCode(t.language) === own && isSignsTrack(t))
  } else if (!own && base.subtitles && base.subtitles !== 'off') {
    // A library language means dialogue subtitles in it, even when the audio is that language too.
    full = true
  }
  const lang = own || base.subtitles
  if (!lang) {
    // Nothing chosen anywhere: English dialogue subtitles, CC/SDH first, even with English audio.
    return { audio: saved && saved.audio ? saved.audio : base.audio, subtitles: DEFAULT_SUBTITLES, subtitlesFull: true }
  }
  const out: TrackChoice = { audio: saved && saved.audio ? saved.audio : base.audio, subtitles: lang, subtitlesFull: full }
  if (own && saved && typeof saved.subtitlesHi === 'boolean') out.subtitlesHi = saved.subtitlesHi
  return out
}
