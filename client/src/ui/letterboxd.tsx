// Your Letterboxd log on a movie page: stars, watched date, rewatch / liked marks and the review.
// Shows nothing when the film is not logged (404) or the server has no Letterboxd.

import { useEffect, useState } from 'preact/hooks'
import type { LetterboxdEntry } from '../api/letterboxd'
import { dateText, isLongReview, ratingText, safeLink, starString } from '../api/letterboxd'
import { isTizen, isWindowsApp } from '../platform'
import { useApp } from './app'
import { Button } from './components'
import { Icon } from './transit/src/Icon'

export function LetterboxdBlock(props: { tmdbId: number | null }) {
  const { extras, features } = useApp()
  const [entry, setEntry] = useState<LetterboxdEntry | null>(null)
  const [open, setOpen] = useState(false)
  const id = props.tmdbId
  const on = extras.shared && features.letterboxd && id != null

  useEffect(() => {
    setEntry(null)
    setOpen(false)
    if (!on || id == null) return
    let live = true
    extras.letterboxdEntry(id).then((e) => { if (live) setEntry(e) }, () => undefined)
    return () => { live = false }
  }, [id, on])

  if (!entry) return null
  const stars = starString(entry.rating)
  const when = dateText(entry.watchedDate)
  const long = isLongReview(entry.review)
  const link = isTizen || isWindowsApp ? null : safeLink(entry.letterboxdUri)
  return (
    <div class="lb" data-keep="">
      <div class="where-title">Your Letterboxd</div>
      <div class="lb-line">
        {stars ? <span class="lb-stars no-liga" aria-label={ratingText(entry.rating) + ' out of 5'}>{stars}</span> : null}
        {when ? <span class="chip chip-outline">{'Watched ' + when}</span> : null}
        {entry.rewatch ? <span class="chip chip-outline"><Icon name="restart" />Rewatch</span> : null}
        {entry.liked ? <span class="chip chip-outline"><Icon name="heart-filled" />Liked</span> : null}
      </div>
      {entry.review ? (
        long ? (
          <div
            class={'lb-review lb-review-long' + (open ? '' : ' is-clamped')}
            role="button"
            aria-expanded={open ? 'true' : 'false'}
            data-f=""
            tabIndex={-1}
            onClick={() => setOpen(!open)}
          >
            {entry.review}
            <span class="lb-more">{open ? 'Show less' : 'Show more'}</span>
          </div>
        ) : <div class="lb-review">{entry.review}</div>
      ) : null}
      {link ? (
        <div class="lb-link">
          <Button class="btn-sm btn-ghost" icon="external-link" onClick={() => { window.open(link, '_blank', 'noopener') }}>Open on Letterboxd</Button>
        </div>
      ) : null}
    </div>
  )
}
