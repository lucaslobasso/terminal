// Run after `vite build --config vite.tizen.config.ts`.
// Builds a clean dist-tizen/app/ (the folder `tizen package` signs) and checks the bundle
// for APIs that do not exist in Chromium 63 (Tizen 5.0).
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFonts } from '../../src/ui/transit/extract-fonts.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..') // client/
const buildDir = join(root, 'dist-tizen', 'build')
const appDir = join(root, 'dist-tizen', 'app')
// The UI the Terminal server hands out for in-app updates (served at /tv/, see docker/Dockerfile).
const tvDir = join(root, 'dist-tizen', 'tv')

// The oldest shell (boot.js SHELL_VERSION) this UI runs on. Raise it to SHELL_VERSION only when
// the UI starts to need something a new shell brings (a loader API, a config.xml privilege):
// older installs are then told to reinstall instead of being offered the update.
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
// boot.js is hand-written ES5 that runs before anything else; keep ES2015+ syntax out of it.
const BOOT_FORBIDDEN = JS_FORBIDDEN.concat(['=>', 'const ', 'let ', '`', 'class ', 'async ', 'await ', '...'])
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
for (const f of ['config.xml', 'boot.js', 'icon.png']) {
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

// ---- Version stamp, index.html and the /tv/ update bundle ---------------------------------
const jsBuf = readFileSync(jsSrc)
const cssBuf = Buffer.from(fonts.css, 'utf8')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
// The version is the content hash, so "differs from the running UI" means "has changed".
const version = sha256(Buffer.concat([jsBuf, Buffer.from([10]), cssBuf])).slice(0, 12)
const built = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now()
const fontNames = readdirSync(join(appDir, 'fonts')).filter((x) => x.endsWith('.woff2')).sort()
const bootText = readFileSync(join(here, 'boot.js'), 'utf8')
const shellMatch = /var SHELL_VERSION = (\d+)/.exec(bootText)
if (!shellMatch) fail('boot.js: "var SHELL_VERSION = <n>" not found')
const shellVersion = Number(shellMatch[1])
if (SHELL_MIN > shellVersion) fail(`SHELL_MIN (${SHELL_MIN}) is above boot.js SHELL_VERSION (${shellVersion})`)

const indexSrc = readFileSync(join(here, 'index.html'), 'utf8')
if (indexSrc.indexOf('<!--BUNDLE-->') < 0) fail('index.html: <!--BUNDLE--> placeholder missing')
const bundleInfo = { version, built, shellMin: SHELL_MIN, fonts: fontNames }
writeFileSync(join(appDir, 'index.html'), indexSrc.replace('<!--BUNDLE-->', `<script>window.__terminalBundle = ${JSON.stringify(bundleInfo)}</script>`))

rmSync(tvDir, { recursive: true, force: true })
mkdirSync(tvDir, { recursive: true })
writeFileSync(join(tvDir, 'app.js'), jsBuf)
writeFileSync(join(tvDir, 'app.css'), cssBuf)
const manifest = {
  version,
  built,
  shellMin: SHELL_MIN,
  files: [
    { name: 'app.js', size: jsBuf.length, sha256: sha256(jsBuf) },
    { name: 'app.css', size: cssBuf.length, sha256: sha256(cssBuf) },
  ],
  // The cached UI loads these from the installed app's fonts/; a name the shell lacks means
  // the update needs a reinstall.
  fonts: fontNames,
}
writeFileSync(join(tvDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

const js = compatGuard('app.js', readFileSync(jsSrc, 'utf8'), JS_FORBIDDEN, null)
const css = compatGuard('app.css', fonts.css, CSS_FORBIDDEN, CSS_WARN_GAP)
const boot = compatGuard('boot.js', bootText, BOOT_FORBIDDEN, null)

for (const w of css.warnings) console.warn(`WARNING ${w}`)
const errors = [...js.errors, ...css.errors, ...boot.errors]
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
