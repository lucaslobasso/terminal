// PIN gate Settings panels: the shared transit-ui account and users panels, wired to Terminal's
// key hook and focus scopes (same deps as update.tsx).

import { createAuthUi } from './transit/src/auth/panels'
import { useKeys } from './app'
import { focusEl, focusFirst, popScope, pushScope } from './focus'

export const { AccountPanel, UsersPanel } = createAuthUi({
  useKeys: (handler, active) => useKeys((a) => handler(a), active),
  pushScope: (el) => pushScope(el),
  popScope: (el) => popScope(el),
  focusFirst: () => focusFirst(),
  focusEl: (el) => focusEl(el),
})
