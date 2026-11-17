import { render } from 'preact'
import './ui/styles.css'
import { App } from './ui/app'

let root = document.getElementById('app')
if (!root) {
  root = document.createElement('div')
  root.id = 'app'
  document.body.appendChild(root)
}
render(<App />, root)
