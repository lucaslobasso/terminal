// Run after `vite build --config vite.tizen.config.ts`.
// Builds a clean dist-tizen/app/ (the folder `tizen package` signs) and checks the bundle
// for APIs that do not exist in Chromium 63 (Tizen 5.0).
// The shared TV shell part (boot.js, index.html with window.__transitApp/__transitBundle, the
// content-hash version, the /tv/ bundle and boot.js's ES5 guard) is transit-ui's
// assemble-shell.mjs, vendored next to this file; the app config is src/app-config.json.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFonts } from '../../src/ui/transit/extract-fonts.mjs'
import { assembleShell, compatGuard, readAppConfig } from './assemble-shell.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..') // client/
const buildDir = join(root, 'dist-tizen', 'build')
const appDir = join(root, 'dist-tizen', 'app')
// The UI the Terminal server hands out for in-app updates (served at /tv/, see docker/Dockerfile).
const tvDir = join(root, 'dist-tizen', 'tv')

// The oldest shell (boot.js SHELL_VERSION) this UI runs on. Raise it to SHELL_VERSION only when
// the UI starts to need something a new shell brings (a loader API, a config.xml privilege):
// older installs are then told to reinstall instead of being offered the update.
// Raise to 2 once every TV has the .wgt with the PIN gate device key (TRANSIT_DEVICE_KEY=<key> npm run wgt;
// shell 2): an old install then gets "A new TV app is needed" instead of 401s. Left at 1 until then.
const SHELL_MIN = 1

// ---- Pattern lists: extend here ---------------------------------------------------------
const JS_FORBIDDEN = [
  '.flatMap(',
  '.flat()',
  'Object.fromEntries',
  '.replaceAll(',
  '.matchAll(',
  '.trimStart(',
  '.trimEnd(',
  'Promise.allSettled',
  'globalThis',
  'queueMicrotask',
  'AbortController',
  'ResizeObserver',
  '.replaceChildren(',
  'structuredClone',
  'import(', // dynamic import must not survive in the single-file bundle
]
// boot.js (hand-written ES5) is checked against this list plus assemble-shell's BOOT_SYNTAX.
const CSS_FORBIDDEN = [
  'aspect-ratio',
  'inset:',
  'clamp(',
  ':focus-visible',
  ':is(',
  ':where(',
  ':has(',
  'backdrop-filter',
]
// `gap:` is fine in grid (grid-gap, or gap on a grid container) but not in flexbox on Chromium 63.
const CSS_WARN_GAP = /(^|[^-\w])gap\s*:/g
// -----------------------------------------------------------------------------------------

function fail(msg) {
  console.error(`
assemble: ${msg}`)
  process.exit(1)
}

const jsSrc = join(buildDir, 'app.js')
const cssSrc = join(buildDir, 'app.css')
if (!existsSync(jsSrc)) {
  fail(`bundle not found: ${jsSrc}\nRun "npm run build:tizen" (the Vite build must run first).`)
}
if (!existsSync(cssSrc)) {
  fail(
    `stylesheet not found: ${cssSrc}\nVite emitted no CSS (check build.lib.cssFileName in vite.tizen.config.ts). index.html links app.css, so this is an error.`,
  )
}

rmSync(appDir, { recursive: true, force: true })
mkdirSync(appDir, { recursive: true })
for (const f of ['config.xml', 'icon.png']) {
  const src = join(here, f)
  if (!existsSync(src)) fail(`missing shell file: ${src}`)
  cpSync(src, join(appDir, f))
}
cpSync(jsSrc, join(appDir, 'app.js'))
// Vite's library build inlines the transit-ui fonts into app.css; move the woff2 files back out
// (extractFonts also fails on a url() that does not resolve inside the app folder).
let fonts
try {
  fonts = extractFonts(readFileSync(cssSrc, 'utf8'), { outDir: appDir, woff2Only: true })
} catch (e) {
  fail(e.message)
}
writeFileSync(join(appDir, 'app.css'), fonts.css)

// ---- boot.js, index.html, version stamp and the /tv/ update bundle (shared) --------------
let app
let shell
try {
  app = readAppConfig(join(root, 'src', 'app-config.json'))
  shell = assembleShell({
    shellDir: here,
    appDir,
    tvDir,
    app,
    jsBuf: readFileSync(jsSrc),
    cssBuf: Buffer.from(fonts.css, 'utf8'),
    shellMin: SHELL_MIN,
    jsForbidden: JS_FORBIDDEN,
  })
} catch (e) {
  fail(e.message)
}
const { version, shellVersion } = shell

const js = compatGuard('app.js', readFileSync(jsSrc, 'utf8'), JS_FORBIDDEN, null)
const css = compatGuard('app.css', fonts.css, CSS_FORBIDDEN, CSS_WARN_GAP)

for (const w of css.warnings) console.warn(`WARNING ${w}`)
const errors = [...js.errors, ...css.errors, ...shell.errors]
if (errors.length) {
  console.error(`\nCompatibility guard failed (${errors.length} hit${errors.length === 1 ? '' : 's'}); Tizen 5.0 runs Chromium 63:`)
  for (const e of errors) console.error(`  ${e}`)
  process.exit(1)
}

for (const f of ['app.js', 'app.css', 'fonts']) {
  if (f === 'fonts') {
    const n = readdirSync(join(appDir, f)).filter((x) => x.endsWith('.woff2')).length
    console.log(`fonts/: ${n} woff2 file(s)`)
    continue
  }
  const size = statSync(join(appDir, f)).size
  console.log(`${f}: ${size} bytes (${(size / 1024).toFixed(1)} KB)`)
}
console.log(`UI ${version} (shell ${shellVersion}, shellMin ${SHELL_MIN})`)
console.log(`Assembled ${appDir} and ${tvDir}`)
