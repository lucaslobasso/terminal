// The actions sheet: what can be done with one item (watched, remove from Continue Watching,
// keep, delete), plus the delete confirmation. It floats over the current screen, confines the
// remote to itself while open and gives the focus back to whatever opened it.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { MediaItem } from '../api/types'
import { useApp, useKeys } from './app'
import type { ActionsRequest } from './app'
import { actionIds, deleteChoices, hidePlan } from './actions'
import type { ActionId, DeleteChoice } from './actions'
import { Button, episodeParts, errorText, joinDot } from './components'
import { focusEl, focusFirst, popScope, pushScope } from './focus'
import { Icon } from './transit/src/Icon'
import type { IconName } from './transit/src/Icon'
import { rlog } from './transit/src/shell/remote-log'

function itemTitle(it: MediaItem): string {
  return it.kind === 'episode' && it.seriesTitle ? it.seriesTitle : it.title
}

function itemSub(it: MediaItem): string {
  if (it.kind === 'episode') return joinDot(episodeParts(it).concat([it.title]))
  if (it.kind === 'series') return 'Series'
  if (it.kind === 'season') return it.title
  return it.year ? String(it.year) : ''
}

const LABELS: { [k in ActionId]: { label: string; icon: IconName } } = {
  played: { label: 'Mark as watched', icon: 'check' },
  unplayed: { label: 'Mark as unwatched', icon: 'undo' },
  hide: { label: 'Remove from Continue Watching', icon: 'eye-off' },
  keep: { label: 'Keep (never auto-remove)', icon: 'pin' },
  unkeep: { label: 'Stop keeping', icon: 'unpin' },
  delete: { label: 'Delete…', icon: 'trash' },
}

export function ActionSheet(props: { req: ActionsRequest; onClose: () => void }) {
  const { api, extras, features, toast } = useApp()
  const { req } = props
  const item = req.item
  const layer = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<'menu' | 'confirm'>('menu')
  const [kept, setKept] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)

  const keepable = features.autoRemove && features.isAdmin
  useEffect(() => {
    if (!keepable) return
    extras.keep().then(
      (ids) => { if (alive.current) setKept(ids.indexOf(item.id) >= 0 || (!!item.seriesId && ids.indexOf(item.seriesId) >= 0)) },
      () => { if (alive.current) setKept(false) },
    )
  }, [])

  // Own focus scope while open; the opener gets the focus back afterwards.
  useEffect(() => {
    const el = layer.current
    if (!el) return
    pushScope(el)
    focusFirst()
    return () => {
      alive.current = false
      popScope(el)
      const o = opener.current
      if (!(o && document.body.contains(o) && o.offsetWidth > 0 && focusEl(o))) focusFirst()
    }
  }, [])

  useEffect(() => {
    focusFirst()
  }, [step, kept === null])

  useKeys((a) => {
    if (a === 'back' || a === 'menu') {
      if (busy) return true
      if (step === 'confirm') setStep('menu')
      else props.onClose()
      return true
    }
    return false
  }, true)

  const run = async (what: string, fn: () => Promise<void>, done: string, change: 'played' | 'hidden' | 'kept') => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      toast(done)
      if (req.onDone) req.onDone(change)
      props.onClose()
    } catch (e) {
      if (!alive.current) return
      setBusy(false)
      toast('Could not ' + what + ': ' + errorText(e))
    }
  }

  const doAction = (id: ActionId) => {
    if (id === 'played' || id === 'unplayed') {
      run('update', () => api.setPlayed(item.id, id === 'played'), id === 'played' ? 'Marked as watched' : 'Marked as unwatched', 'played')
    } else if (id === 'hide') {
      const plan = hidePlan(item)
      run('remove it', async () => {
        await extras.hide(plan.hideId)
        if (plan.resetId) await api.resetProgress(plan.resetId).catch(() => undefined)
      }, 'Removed from Continue Watching', 'hidden')
    } else if (id === 'keep' || id === 'unkeep') {
      run('update', () => extras.setKeep(item.id, id === 'keep'), id === 'keep' ? 'Kept: auto-remove will skip it' : 'No longer kept', 'kept')
    } else if (id === 'delete') {
      setStep('confirm')
    }
  }

  const doDelete = async (c: DeleteChoice) => {
    if (busy) return
    setBusy(true)
    // TV diagnostics (`docker logs terminal | grep tvlog`): the press reached the request.
    rlog('delete', c.scope + ' ' + c.itemId + ' (' + itemTitle(item) + ')')
    try {
      const r = await extras.deleteItem(c.itemId, c.scope)
      rlog('delete', 'done: ' + r.message)
      toast(r.message || (r.deleted === 1 ? 'Deleted' : 'Deleted ' + r.deleted + ' items'))
      if (req.onDone) req.onDone('deleted')
      props.onClose()
    } catch (e) {
      if (!alive.current) return
      setBusy(false)
      rlog('delete', 'failed: ' + errorText(e), 'warn')
      toast('Could not delete: ' + errorText(e))
    }
  }

  let ids = actionIds({ item, features, inContinue: !!req.inContinue, kept: !!kept })
  // The keep state is still loading: leave the entry out rather than show the wrong one.
  if (keepable && kept === null) ids = ids.filter((i) => i !== 'keep' && i !== 'unkeep')

  if (step === 'confirm') {
    const choices = deleteChoices(item, { season: req.season, hasWatched: req.hasWatched })
    return (
      <div class="sheet-layer" ref={layer}>
        <div class="sheet-backdrop dialog-backdrop" />
        <div class="dialog dialog-danger" role="alertdialog">
          <h2 class="dialog-title">Delete “{itemTitle(item)}”?</h2>
          <p class="dialog-text">
            The files are deleted through Radarr or Sonarr, which also stop downloading them again.
            Something added by hand, outside Radarr or Sonarr, cannot be deleted here.
            This cannot be undone.
          </p>
          <div class="dialog-actions">
            <Button first onClick={() => setStep('menu')} disabled={busy}>Cancel</Button>
            {choices.map((c) => (
              <Button key={c.scope + c.itemId} class="btn-danger" icon="trash" onClick={() => doDelete(c)} disabled={busy}>
                {c.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div class="sheet-layer" ref={layer}>
      <div class="sheet-backdrop" onClick={() => { if (!busy) props.onClose() }} />
      <div class="sheet" role="menu">
        <div class="sheet-grab" />
        <div class="sheet-head">
          <div class="sheet-title">{itemTitle(item)}</div>
          <div class="sheet-sub">{itemSub(item)}</div>
        </div>
        <div class="sheet-body list list-menu">
          {ids.map((id, i) => (
            <div
              key={id}
              class={'list-item' + (id === 'delete' ? ' list-item-danger' : '')}
              role="menuitem"
              data-f=""
              data-f-first={i === 0 ? '' : undefined}
              tabIndex={-1}
              aria-disabled={busy ? 'true' : undefined}
              onClick={() => doAction(id)}
            >
              <Icon name={LABELS[id].icon} />
              <span class="list-main"><span class="list-title">{LABELS[id].label}</span></span>
            </div>
          ))}
        </div>
        {!features.delete && !features.autoRemove && !extras.shared
          ? <div class="sheet-note">Deleting and auto-remove need the Terminal server.</div>
          : null}
      </div>
    </div>
  )
}
