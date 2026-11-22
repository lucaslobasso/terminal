import { describe, expect, it } from 'vitest'
import { isSignsTrack, languageCode, pickAudio, pickSubtitle } from './tracks'
import type { AudioTrack, SubtitleTrack } from '../api/types'

function audio(index: number, language: string): AudioTrack {
  return { index, ordinal: index, language, label: language, codec: 'aac', isDefault: false }
}

function sub(index: number, language: string, label = language, isForced = false): SubtitleTrack {
  return { index, language, label, codec: 'subrip', isText: true, isAss: false, isForced, isDefault: false }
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
