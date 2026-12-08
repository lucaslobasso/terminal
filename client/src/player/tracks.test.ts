import { describe, expect, it } from 'vitest'
import { effectivePrefs, isSignsTrack, languageCode, pickAudio, pickSubtitle, startAudio } from './tracks'
import type { TrackChoice } from './tracks'
import type { AudioTrack, SubtitleTrack } from '../api/types'

function audio(index: number, language: string): AudioTrack {
  return { index, ordinal: index, language, label: language, codec: 'aac', isDefault: false }
}

function sub(index: number, language: string, label = language, isForced = false, hi = /\b(SDH|CC)\b/.test(label)): SubtitleTrack {
  return { index, language, label, codec: 'subrip', isText: true, isAss: false, isForced, isHearingImpaired: hi, isDefault: false }
}

describe('languageCode', () => {
  it('normalises two- and three-letter codes', () => {
    expect(languageCode('ja')).toBe('jpn')
    expect(languageCode('JPN')).toBe('jpn')
    expect(languageCode('jp')).toBe('jpn')
    expect(languageCode('fra')).toBe('fre')
  })

  it('drops the region', () => {
    expect(languageCode('en-US')).toBe('eng')
    expect(languageCode('pt_BR')).toBe('por')
  })

  it('returns unknown codes lowercased, and empty for nothing', () => {
    expect(languageCode('XYZ')).toBe('xyz')
    expect(languageCode('')).toBe('')
  })
})

describe('pickAudio', () => {
  const tracks = [audio(1, 'eng'), audio(2, 'jpn'), audio(3, 'spa')]

  it('takes the preferred language, matching by alias', () => {
    expect(pickAudio([audio(1, 'eng'), audio(2, 'ja')], 'jpn', 1)).toBe(2)
    expect(pickAudio(tracks, 'spa', 1)).toBe(3)
  })

  it('falls back to the server default when the preference is empty or missing', () => {
    expect(pickAudio(tracks, '', 2)).toBe(2)
    expect(pickAudio(tracks, 'ger', 3)).toBe(3)
  })

  it('falls back to the first track when the server default is not in the list', () => {
    expect(pickAudio(tracks, '', 99)).toBe(1)
    expect(pickAudio(tracks, '', -1)).toBe(1)
  })

  it('returns -1 for no tracks', () => {
    expect(pickAudio([], 'jpn', 0)).toBe(-1)
  })
})

describe('startAudio (original language first)', () => {
  it('maps TMDB 639-1 codes onto file tags', () => {
    expect(languageCode('ko')).toBe('kor')
    expect(languageCode('ru')).toBe('rus')
    expect(languageCode('nld')).toBe(languageCode('nl'))
  })

  it('takes the original language over the library preference and the file default', () => {
    const tracks = [audio(1, 'spa'), audio(2, 'eng'), audio(3, 'jpn')]
    const want = startAudio(null, { audio: 'eng', subtitles: '' }, 'ja')
    expect(want).toBe('jpn')
    expect(pickAudio(tracks, want, 1)).toBe(3)
    expect(pickAudio([audio(1, 'spa'), audio(2, 'rus')], startAudio(null, null, 'ru'), 1)).toBe(2)
  })

  it("keeps the viewer's own pick for the series", () => {
    expect(startAudio({ audio: 'spa' }, null, 'en')).toBe('spa')
  })

  it('falls back to the library, then the file default, without an original language', () => {
    expect(startAudio(null, { audio: 'jpn', subtitles: '' }, null)).toBe('jpn')
    expect(startAudio(null, null, null)).toBe('')
    // Original language missing from the file: the file's default track.
    expect(pickAudio([audio(1, 'spa'), audio(2, 'eng')], startAudio(null, null, 'fr'), 2)).toBe(2)
  })
})

describe('pickSubtitle', () => {
  const signs = sub(2, 'eng', 'English - Signs & Songs')
  const full = sub(3, 'eng', 'English')

  it('off means none', () => {
    expect(pickSubtitle([full], 'off', 'jpn', 3)).toBe(-1)
  })

  it('auto uses the server default when it exists', () => {
    expect(pickSubtitle([signs, full], '', 'jpn', 3)).toBe(3)
  })

  it('auto without a usable server default means none', () => {
    expect(pickSubtitle([signs, full], '', 'jpn', -1)).toBe(-1)
    expect(pickSubtitle([signs, full], '', 'jpn', 42)).toBe(-1)
  })

  it('prefers the full track over a signs track in the preferred language', () => {
    expect(pickSubtitle([signs, full], 'eng', 'jpn', -1)).toBe(3)
  })

  it('treats forced tracks as signs tracks', () => {
    const forced = sub(5, 'eng', 'English', true)
    expect(pickSubtitle([forced, full], 'eng', 'jpn', -1)).toBe(3)
    expect(pickSubtitle([forced, full], 'eng', 'eng', -1)).toBe(5)
  })

  it('uses a signs track when it is all there is in that language', () => {
    expect(pickSubtitle([signs], 'eng', 'jpn', -1)).toBe(2)
  })

  it('when the audio is already in the preferred language, only a signs track is wanted', () => {
    expect(pickSubtitle([signs, full], 'eng', 'en-US', -1)).toBe(2)
    expect(pickSubtitle([full], 'eng', 'eng', -1)).toBe(-1)
  })

  it('a remembered full-track choice keeps full subtitles on, even in the audio language', () => {
    // Agatha All Along: English audio, English [SDH] picked by hand on the previous episode.
    const sdh = sub(2, 'eng', 'English [SDH] - SUBRIP')
    expect(pickSubtitle([sdh], 'eng', 'eng', -1)).toBe(-1)
    expect(pickSubtitle([sdh], 'eng', 'eng', -1, true)).toBe(2)
    expect(pickSubtitle([signs, full], 'eng', 'eng', -1, true)).toBe(3)
    // Only signs in that language: still the signs track.
    expect(pickSubtitle([signs], 'eng', 'eng', -1, true)).toBe(2)
  })

  it('returns -1 when no track matches the preference', () => {
    expect(pickSubtitle([signs, full], 'spa', 'jpn', 3)).toBe(-1)
    expect(pickSubtitle([], 'eng', 'jpn', -1)).toBe(-1)
  })
})

describe('isSignsTrack', () => {
  it('tells signs and forced tracks from dialogue', () => {
    expect(isSignsTrack(sub(1, 'eng', 'English - Signs & Songs'))).toBe(true)
    expect(isSignsTrack(sub(1, 'eng', 'English', true))).toBe(true)
    expect(isSignsTrack(sub(1, 'eng', 'English [SDH] - SUBRIP'))).toBe(false)
  })
})

describe('effectivePrefs + pickSubtitle (start of the next episode)', () => {
  // Agatha All Along S01E02 as Jellyfin lists it: English audio, English [SDH] and others.
  const tracks = [sub(2, 'eng', 'English [SDH] - SUBRIP'), sub(3, 'zho', 'Chinese - SUBRIP'), sub(8, 'spa', 'European Spanish - SUBRIP')]
  /** What chooseSub saves, through the same JSON round trip localStorage does. */
  const saved = (c: TrackChoice): TrackChoice => JSON.parse(JSON.stringify(c))
  const start = (choice: TrackChoice | null, lib: { audio: string; subtitles: string } | null = null) => {
    const prefs = effectivePrefs(choice, lib, tracks)
    return pickSubtitle(tracks, prefs.subtitles || '', 'eng', -1, prefs.subtitlesFull)
  }

  it('previously chose eng full subtitles -> the next episode starts with them on', () => {
    expect(start(saved({ subtitles: 'eng', subtitlesFull: true }))).toBe(2)
  })

  it('works the same for a movie (choice keyed by the item) and a series (keyed by the series)', () => {
    // The key only decides where the choice is stored; the same record gives the same start.
    expect(start(saved({ audio: 'eng', subtitles: 'eng', subtitlesFull: true }))).toBe(2)
  })

  it('an old save without subtitlesFull still turns them on when there is no signs track', () => {
    expect(start(saved({ subtitles: 'eng' }))).toBe(2)
  })

  it('an old save keeps the signs-only rule when a signs track exists', () => {
    const withSigns = tracks.concat([sub(30, 'eng', 'English - Signs & Songs')])
    const prefs = effectivePrefs({ subtitles: 'eng' }, null, withSigns)
    expect(pickSubtitle(withSigns, prefs.subtitles || '', 'eng', -1, prefs.subtitlesFull)).toBe(30)
  })

  it('a signs track picked by hand (subtitlesFull false) stays signs-only', () => {
    expect(start(saved({ subtitles: 'eng', subtitlesFull: false }))).toBe(-1)
  })

  it('"off" stays off, and a library language turns on full subtitles even with that audio', () => {
    expect(start(saved({ subtitles: 'off' }))).toBe(-1)
    expect(start(null, { audio: '', subtitles: 'eng' })).toBe(2)
    expect(start(null, { audio: '', subtitles: 'spa' })).toBe(8)
  })

  it('the hand-picked choice wins over the library preference', () => {
    expect(start(saved({ subtitles: 'spa', subtitlesFull: true }), { audio: '', subtitles: 'off' })).toBe(8)
    expect(start(saved({ audio: 'eng' }), { audio: '', subtitles: 'spa' })).toBe(8)
  })
})

describe('default: English subtitles, CC/SDH first', () => {
  const plain = sub(1, 'eng', 'English - SUBRIP')
  const sdh = sub(2, 'eng', 'English [SDH] - SUBRIP')
  const signs = sub(3, 'eng', 'English - Signs & Songs')
  const spa = sub(8, 'spa', 'European Spanish - SUBRIP')
  const start = (tracks: SubtitleTrack[], saved: TrackChoice | null = null, lib: { audio: string; subtitles: string } | null = null,
    audio = 'eng') => {
    const prefs = effectivePrefs(saved, lib, tracks)
    return pickSubtitle(tracks, prefs.subtitles || '', audio, -1, prefs.subtitlesFull, prefs.subtitlesHi !== false)
  }

  it('defaults to English full subtitles when nothing is set', () => {
    expect(effectivePrefs(null, null, [])).toMatchObject({ subtitles: 'eng', subtitlesFull: true })
    expect(effectivePrefs({ audio: 'jpn' }, { audio: '', subtitles: '' }, [])).toMatchObject({ audio: 'jpn', subtitles: 'eng', subtitlesFull: true })
  })

  it('picks English SDH even when the audio is English', () => {
    expect(start([plain, sdh, spa])).toBe(2)
    expect(start([plain, sdh, spa], null, null, 'jpn')).toBe(2)
  })

  it('ranks SDH, then other full, then signs', () => {
    expect(start([signs, plain, sdh])).toBe(2)
    expect(start([signs, plain])).toBe(1)
    expect(start([signs])).toBe(3)
  })

  it('a saved non-SDH choice sticks', () => {
    expect(start([sdh, plain], { subtitles: 'eng', subtitlesFull: true, subtitlesHi: false })).toBe(1)
    expect(start([sdh, plain], { subtitles: 'eng', subtitlesFull: true, subtitlesHi: true })).toBe(2)
  })

  it('old saved choices without subtitlesHi prefer SDH', () => {
    expect(start([plain, sdh], { subtitles: 'eng', subtitlesFull: true })).toBe(2)
    expect(start([plain, sdh], { subtitles: 'eng' })).toBe(2)
  })

  it('saved or library off wins', () => {
    expect(start([sdh], { subtitles: 'off' })).toBe(-1)
    expect(start([sdh], null, { audio: '', subtitles: 'off' })).toBe(-1)
  })

  it('a library or saved other language wins', () => {
    expect(start([sdh, spa], null, { audio: '', subtitles: 'spa' })).toBe(8)
    expect(start([sdh, spa], { subtitles: 'spa', subtitlesFull: true })).toBe(8)
  })

  it('no English track means none', () => {
    expect(start([spa])).toBe(-1)
    expect(start([])).toBe(-1)
  })
})
