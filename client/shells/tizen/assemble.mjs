// Run after `vite build --config vite.tizen.config.ts`.
// Builds a clean dist-tizen/app/ (the folder `tizen package` signs) and checks the bundle
// for APIs that do not exist in Chromium 63 (Tizen 5.0).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..') // client/
const buildDir = join(root, 'dist-tizen', 'build')
const appDir = join(root, 'dist-tizen', 'app')
// transit-ui's vendored fonts (Fira Code). Vite's library build inlines them into app.css as
// data: URLs, woff2 and woff alike; see shipFonts below.
const fontDir = join(root, 'src', 'ui', 'transit', 'fonts')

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

const CONTEXT = 40

function fail(msg) {
  console.error(`\nassemble: ${msg}`)
  process.exit(1)
}

function snippet(text, start, len) {
  const from = Math.max(0, start - CONTEXT)
  const to = Math.min(text.length, start + len + CONTEXT)
  return text.slice(from, to).replace(/\s+/g, ' ')
}

function findAll(text, needle) {
  const hits = []
  let i = text.indexOf(needle)
  while (i !== -1) {
    hits.push(i)
    i = text.indexOf(needle, i + needle.length)
  }
  return hits
}

/** Returns { errors: string[], warnings: string[] } for one file's text. */
export function compatGuard(file, text, forbidden, gapRegex) {
  const errors = []
  const warnings = []
  for (const pat of forbidden) {
    for (const off of findAll(text, pat)) {
      errors.push(`${file} @${off}: "${pat}"  ...${snippet(text, off, pat.length)}...`)
    }
  }
  if (gapRegex) {
    for (const m of text.matchAll(gapRegex)) {
      const off = m.index + m[1].length
      warnings.push(
        `${file} @${off}: gap declaration - verify it is inside a grid container (flex gap is missing in Chromium 63)  ...${snippet(text, off, 4)}...`,
      )
    }
  }
  return { errors, warnings }
}

/**
 * The library build inlines every font as base64. Chromium 63 reads woff2, so the woff
 * fallbacks are dropped and each woff2 goes back to being a file in fonts/ next to app.css
 * (app.css is ~4x smaller and the TV decodes only the weights it uses).
 */
function shipFonts(css) {
  if (!existsSync(fontDir)) fail(`transit-ui fonts not found: ${fontDir}
Run node ../transit-ui/sync.mjs terminal`)
  const outFonts = join(appDir, 'fonts')
  mkdirSync(outFonts, { recursive: true })
  let shipped = 0
  for (const f of readdirSync(fontDir)) {
    const b64 = readFileSync(join(fontDir, f)).toString('base64')
    if (f.endsWith('.woff2')) {
      const inline = `url(data:font/woff2;base64,${b64})`
      if (css.indexOf(inline) < 0) continue
      css = css.split(inline).join(`url(fonts/${f})`)
      cpSync(join(fontDir, f), join(outFonts, f))
      shipped++
    } else if (f.endsWith('.woff')) {
      // The fallback entry after its woff2 (minified or not): `, url(data:font/woff;...) format("woff")`.
      let i = css.indexOf(`url(data:font/woff;base64,${b64})`)
      while (i >= 0) {
        const comma = css.lastIndexOf(',', i)
        const end = css.indexOf(')', css.indexOf('format(', i)) + 1
        css = css.slice(0, comma) + css.slice(end)
        i = css.indexOf(`url(data:font/woff;base64,${b64})`)
      }
    } else if (f === 'OFL.txt') {
      cpSync(join(fontDir, f), join(outFonts, f))
    }
  }
  if (!shipped) fail('no transit-ui font found inlined in app.css (did fonts.css or the build change?)')
  if (css.indexOf('data:font/') >= 0) fail('app.css still inlines a font that assemble.mjs does not know')
  return css
}

/** Every url() in app.css must be a data: URL or a file inside the app folder. */
function checkCssUrls(css) {
  const bad = []
  const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
  let m
  while ((m = re.exec(css))) {
    const u = m[2]
    if (u.indexOf('data:') === 0 || u[0] === '#') continue
    if (!existsSync(join(appDir, u.split('?')[0].split('#')[0]))) bad.push(u)
  }
  if (bad.length) fail(`app.css references files missing from the app folder: ${bad.join(', ')}`)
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
for (const f of ['config.xml', 'index.html', 'icon.png']) {
  const src = join(here, f)
  if (!existsSync(src)) fail(`missing shell file: ${src}`)
  cpSync(src, join(appDir, f))
}
cpSync(jsSrc, join(appDir, 'app.js'))
writeFileSync(join(appDir, 'app.css'), shipFonts(readFileSync(cssSrc, 'utf8')))
checkCssUrls(readFileSync(join(appDir, 'app.css'), 'utf8'))

const js = compatGuard('app.js', readFileSync(jsSrc, 'utf8'), JS_FORBIDDEN, null)
const css = compatGuard('app.css', readFileSync(cssSrc, 'utf8'), CSS_FORBIDDEN, CSS_WARN_GAP)

for (const w of css.warnings) console.warn(`WARNING ${w}`)
const errors = [...js.errors, ...css.errors]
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
console.log(`Assembled ${appDir}`)
