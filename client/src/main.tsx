import { render } from 'preact'
import './ui/styles.css'
import { App } from './ui/app'
import { migrateLegacyKeys } from './store'

// Keys saved while the app was called Reel move to the new prefix before anything reads them.
migrateLegacyKeys()

let root = document.getElementById('app')
if (!root) {
  root = document.createElement('div')
  root.id = 'app'
  document.body.appendChild(root)
}
render(<App />, root)
