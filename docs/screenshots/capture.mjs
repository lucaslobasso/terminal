// Takes the README screenshots from a running Terminal server, read-only.
//
//   npm i playwright-core            (in any scratch folder; copy this file there)
//   TERMINAL_URL=http://localhost:7335 JELLYFIN_URL=http://localhost:8096 \
//   JELLYFIN_TOKEN=<access token of a signed-in user> JELLYFIN_USER_ID=<id> JELLYFIN_USER=<name> \
//   TRANSIT_DEVICE_KEY=<key, only with the PIN gate> SCRUB="name1,name2" \
//   EDGE_PATH="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" node capture.mjs <out dir>
//
// Every write (POST/PUT/DELETE) is answered locally with 204, except the ones playback needs to start,
// so nothing is marked, added, deleted or reported to Jellyfin. Names in SCRUB are replaced with "alex"
// before each picture. Writes PNGs; convert them with to-webp.py.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const env = (k, d) => process.env[k] || d
const BASE = env('TERMINAL_URL', 'http://localhost:7335')
const OUT = process.argv[2] || 'out'
const SCRUB = env('SCRUB', '').split(',').filter(Boolean)
const KEY = env('TRANSIT_DEVICE_KEY', '')
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({
  executablePath: env('EDGE_PATH', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),
  headless: true,
  args: ['--remote-debugging-port=' + env('CDP_PORT', '9211'), '--autoplay-policy=no-user-gesture-required'],
})

async function session({ width, height, tv }) {
  const ctx = await browser.newContext({ viewport: { width, height } })
  const origins = new RegExp('^(' + [BASE, env('JELLYFIN_URL', 'http://localhost:8096')].map((u) => u.replace(/[.:/]/g, '\\$&')).join('|') + ')')
  await ctx.route(origins, (route) => {
    const r = route.request()
    if (!/^(GET|HEAD|OPTIONS)$/.test(r.method()) && !/PlaybackInfo|\/api\/titles\/lookup|\/api\/auth\/state/.test(r.url())) {
      return route.fulfill({ status: 204, body: '' })
    }
    if (KEY && r.url().startsWith(BASE)) return route.continue({ headers: { ...r.headers(), 'x-transit-device': KEY } })
    return route.continue()
  })
  const conn = {
    session: { serverUrl: env('JELLYFIN_URL', 'http://localhost:8096'), token: env('JELLYFIN_TOKEN'), userId: env('JELLYFIN_USER_ID'), userName: env('JELLYFIN_USER', 'alex') },
    companionUrl: BASE,
  }
  await ctx.addInitScript(([c, tv]) => {
    localStorage.setItem('terminal.connection', JSON.stringify(c))
    localStorage.setItem('terminal.deviceId', JSON.stringify('terminal-docs-capture'))
    if (tv) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('tv'))
  }, [conn, tv])
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  await sleep(6000)
  return { ctx, page }
}

const tab = async (page, name) => {
  await page.evaluate((n) => [...document.querySelectorAll('nav a, nav button')].find((b) => b.textContent.trim() === n).click(), name)
  await sleep(3500)
}
const open = async (page, title) => {
  await page.evaluate((t) => [...document.querySelectorAll('[data-f]')].filter((e) => e.offsetParent).find((e) => e.textContent.includes(t)).click(), title)
  await sleep(4500)
}
// Scrolls the visible page so the first element whose own text starts with `text` sits `gap` px from the top.
const scrollTo = async (page, text, gap) => {
  await page.evaluate(([t, gap]) => {
    const box = [...document.querySelectorAll('[data-vscroll]')].filter((e) => e.offsetParent).pop()
    const el = [...box.querySelectorAll('h1,h2,h3,button,a')].find((e) => e.textContent.trim().indexOf(t) === 0)
    box.scrollTop += el.getBoundingClientRect().top - gap
  }, [text, gap])
  await sleep(1500)
}
const shot = async (page, name, clip) => {
  await page.evaluate((names) => {
    const re = new RegExp(names.join('|') || '$^', 'gi')
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let n
    while ((n = w.nextNode())) if (re.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(re, 'alex')
    for (const i of document.querySelectorAll('input')) if (re.test(i.value)) i.value = i.value.replace(re, 'alex')
    // The profile avatar shows the user's initial.
    for (const a of document.querySelectorAll('.setting-user *')) if (a.childElementCount === 0 && /^[A-Z]$/.test(a.textContent.trim())) a.textContent = 'A'
  }, SCRUB)
  const vp = page.viewportSize()
  await page.mouse.move(vp.width - 2, 2) // away from the rail, which opens on hover
  await page.screenshot({ path: path.join(OUT, name + '.png'), clip })
  console.log('saved', name)
}

const titles = {
  movie: env('MOVIE', 'Project Hail Mary'),
  show: env('SHOW', 'Foundation'),
  play: env('PLAY', 'THE GHOST IN THE SHELL'),
}

{
  const { ctx, page } = await session({ width: 1600, height: 900 })
  await shot(page, 'home')
  await tab(page, 'Movies'); await shot(page, 'library')
  await open(page, titles.movie); await shot(page, 'movie')
  await tab(page, 'Shows'); await open(page, titles.show); await scrollTo(page, 'Play', 420); await shot(page, 'show')
  await tab(page, 'Search'); await shot(page, 'search')
  await tab(page, 'Watchlist'); await shot(page, 'watchlist')
  await tab(page, 'Queue'); await shot(page, 'queue', { x: 0, y: 0, width: 1600, height: 780 })
  await tab(page, 'Settings'); await scrollTo(page, 'Adding', 40); await shot(page, 'settings')
  // Player: resume an episode from Continue watching, wait for dialogue subtitles, then show the controls.
  await tab(page, 'Home'); await open(page, titles.play)
  for (let i = 0; i < 40; i++) {
    await sleep(3000)
    const cues = await page.evaluate(() => document.querySelectorAll('.sub-cue').length + (document.querySelector('canvas') ? 1 : 0))
    if (cues && i > 3) break
  }
  await page.mouse.move(800, 500); await page.mouse.move(820, 520); await sleep(700)
  await page.screenshot({ path: path.join(OUT, 'player.png') })
  console.log('saved player')
  await ctx.close()
}
{
  const { ctx, page } = await session({ width: 1920, height: 1080, tv: true })
  await shot(page, 'tv')
  await ctx.close()
}
await browser.close()
