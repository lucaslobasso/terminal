// One library as a poster grid, with its sort order and default audio/subtitle languages.

import { useEffect, useState } from 'preact/hooks'
import type { MediaItem, SortKey } from '../../api/types'
import { LANGUAGES, NO_PREFS, languageLabel } from '../../player/tracks'
import type { TrackPrefs } from '../../player/tracks'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, TopBar, VirtualGrid, useReactivated } from '../components'

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'added', label: 'Recently added' },
  { key: 'year', label: 'Year' },
]

const LANG_CODES = LANGUAGES.map((l) => l.code)
const AUDIO_OPTIONS = [''].concat(LANG_CODES)
const SUBTITLE_OPTIONS = ['', 'off'].concat(LANG_CODES)

function optionLabel(code: string): string {
  if (!code) return 'Auto'
  if (code === 'off') return 'Off'
  return languageLabel(code)
}

function nextOf(list: string[], current: string): string {
  const i = list.indexOf(current)
  return list[(i + 1) % list.length]
}

export function LibraryScreen(props: { active: boolean; id: string; title: string }) {
  const { api, extras, nav } = useApp()
  const [sort, setSort] = useState<SortKey>('name')
  const [prefs, setPrefs] = useState<TrackPrefs>(NO_PREFS)
  const [prefsError, setPrefsError] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let live = true
    extras.libraryPrefs().then(
      (all) => { if (live && all[props.id]) setPrefs(all[props.id]) },
      () => undefined,
    )
    return () => { live = false }
  }, [props.id])

  useReactivated(props.active, () => setRefresh((n) => n + 1))

  const savePrefs = (next: TrackPrefs) => {
    setPrefs(next)
    setPrefsError('')
    extras.saveLibraryPrefs(props.id, next).catch(() => setPrefsError('Could not save the preference'))
  }

  const sortIndex = SORTS.findIndex((s) => s.key === sort)

  const header = (
    <div class="grid-header">
      <h1 class="page-title">{props.title}</h1>
      <div class="toolbar">
        <Button onClick={() => setSort(SORTS[(sortIndex + 1) % SORTS.length].key)}>
          Sort: {SORTS[sortIndex].label}
        </Button>
        <Button onClick={() => savePrefs({ audio: nextOf(AUDIO_OPTIONS, prefs.audio), subtitles: prefs.subtitles })}>
          Audio: {optionLabel(prefs.audio)}
        </Button>
        <Button onClick={() => savePrefs({ audio: prefs.audio, subtitles: nextOf(SUBTITLE_OPTIONS, prefs.subtitles) })}>
          Subtitles: {optionLabel(prefs.subtitles)}
        </Button>
        {prefsError ? <span class="toolbar-note">{prefsError}</span> : null}
      </div>
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui">
      <TopBar current={props.id} />
      <VirtualGrid
        fetchPage={(start, limit) => api.libraryItems(props.id, start, limit, sort)}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        resetKey={props.id + '|' + sort}
        refresh={refresh}
        active={props.active}
        header={header}
        emptyText="This library is empty."
        autoFocus
      />
    </ScreenFrame>
  )
}
