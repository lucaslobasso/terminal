// Start screen: what to continue, then what is new in each library.

import { useEffect, useRef } from 'preact/hooks'
import { ScreenFrame, useApp } from '../app'
import { Card, Message, Row, Spinner, TopBar, useAsync, useReactivated } from '../components'
import { ensureFocus, focusFirst } from '../focus'

export function Home(props: { active: boolean }) {
  const { api, nav, setLibraries } = useApp()
  const home = useAsync(() => api.home(), [])
  const data = home.data
  const focusedOnce = useRef(false)

  // Progress changes after playback, so refresh on the way back (keeping what is shown).
  useReactivated(props.active, home.reload)

  useEffect(() => {
    if (!data) return
    setLibraries(data.libraries)
    if (!props.active) return
    if (!focusedOnce.current) {
      focusedOnce.current = true
      focusFirst()
    } else {
      ensureFocus()
    }
  }, [data])

  let content
  if (!data) {
    content = home.error ? <Message text={home.error.message} onRetry={home.reload} first /> : <Spinner />
  } else if (!data.libraries.length) {
    content = <Message text="This server has no movie or TV libraries yet." onRetry={home.reload} />
  } else {
    let first = true
    const isFirst = () => {
      const f = first
      first = false
      return f
    }
    content = (
      <div class="page-rows">
        {data.continueWatching.length ? (
          <Row title="Continue watching">
            {data.continueWatching.map((it) => (
              <Card key={it.id} item={it} variant="thumb" first={isFirst()} onSelect={nav.open} />
            ))}
          </Row>
        ) : null}
        {data.latest.map((l) => (
          <Row key={l.library.id} title={'Recently added in ' + l.library.title}>
            {l.items.map((it) => (
              <Card key={it.id} item={it} variant="poster" first={isFirst()} onSelect={nav.open} />
            ))}
          </Row>
        ))}
        {!data.continueWatching.length && !data.latest.length
          ? <Message text="Nothing here yet. Add some movies or shows to your server." />
          : null}
      </div>
    )
  }

  return (
    <ScreenFrame active={props.active} class="ui">
      <TopBar current="home" />
      <div class="page" data-vscroll="">
        {content}
      </div>
    </ScreenFrame>
  )
}
