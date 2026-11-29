import { render } from 'preact'
// The app config first: the shared TV shell modules read it (window.__transitApp).
import './app-config'
// transit-ui first (fonts, tokens, the Terminal accent, shared components, shell nav), then the
// app's own styles, which build on those tokens.
import './ui/transit/src/fonts.css'
import './ui/transit/src/tokens.css'
import './ui/transit/src/accent.css'
import './ui/transit/src/base.css'
import './ui/transit/src/nav.css'
import './ui/transit/src/auth/auth.css'
import './ui/styles.css'
import { App } from './ui/app'
import { isTizen } from './platform'
import { migrateLegacyKeys } from './store'
import { installRemoteLog } from './ui/transit/src/shell/remote-log'
import { installKeysMode } from './ui/transit/src/keys-mode'
import { AuthGate } from './ui/transit/src/auth/gate'
import { deviceKey } from './ui/transit/src/shell/shell'

// Catch errors from the very start; they are sent once the companion is known (TV only).
installRemoteLog()

// The TV layout (always the rail, wider focus ring, root size by width) is keyed on html.tv,
// so it has to be there before the first render. classList, so other classes survive.
// Development: `?tv=1` previews the TV layout in a browser.
if (isTizen || (import.meta.env.DEV && /[?&]tv=1/.test(window.location.search))) document.documentElement.classList.add('tv')

// Focus rings only after keyboard / remote use on desktop (the TV keeps them; html.tv).
installKeysMode()

// Keys saved while the app was called Reel move to the new prefix before anything reads them.
migrateLegacyKeys()

let root = document.getElementById('app')
if (!root) {
  root = document.createElement('div')
  root.id = 'app'
  document.body.appendChild(root)
}
// PIN gate: on the web (and the Windows app, whose host adds the device key) the page is served by the
// companion, so the gate talks to the page's own origin. The installed TV app always sends its device
// key and only learns the server address at Connect, so it runs without the gate screen.
render(isTizen ? <App /> : (
  <AuthGate base="" deviceKey={deviceKey()} appName="Terminal" glyph="brand-terminal"><App /></AuthGate>
), root)
