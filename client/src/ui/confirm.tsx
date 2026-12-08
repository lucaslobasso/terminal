// A small two-button confirm dialog (AppCtx.confirm), e.g. "On Netflix \u2014 add anyway?". It pushes
// its own focus scope, handles Back through useKeys and gives the focus back to the opener.

import { useEffect, useRef } from 'preact/hooks'
import { useKeys } from './app'
import { Button } from './components'
import { focusEl, focusFirst, popScope, pushScope } from './focus'

export interface ConfirmRequest {
  title: string
  text?: string
  confirmLabel: string
  cancelLabel?: string
  onConfirm(): void
}

export function ConfirmDialog(props: { req: ConfirmRequest; onClose: () => void }) {
  const { req } = props
  const layer = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)

  useEffect(() => {
    const el = layer.current
    if (!el) return
    pushScope(el)
    focusFirst()
    return () => {
      popScope(el)
      const o = opener.current
      if (!(o && document.body.contains(o) && o.offsetWidth > 0 && focusEl(o))) focusFirst()
    }
  }, [])

  useKeys((a) => {
    if (a !== 'back' && a !== 'menu') return false
    props.onClose()
    return true
  }, true)

  return (
    <div class="sheet-layer" ref={layer}>
      <div class="sheet-backdrop dialog-backdrop" onClick={props.onClose} />
      <div class="dialog" role="alertdialog">
        <h2 class="dialog-title">{req.title}</h2>
        {req.text ? <p class="dialog-text">{req.text}</p> : null}
        <div class="dialog-actions">
          <Button first onClick={props.onClose}>{req.cancelLabel || 'Cancel'}</Button>
          <Button primary onClick={() => { props.onClose(); req.onConfirm() }}>{req.confirmLabel}</Button>
        </div>
      </div>
    </div>
  )
}
