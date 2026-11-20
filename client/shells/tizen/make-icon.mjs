// Generates icon.png (512x512) with no dependencies: supersampled shapes -> RGBA -> PNG by hand.
// Usage: node shells/tizen/make-icon.mjs
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 512
const SS = 4 // supersampling per axis
// The app's accent colour (--accent in src/ui/styles.css).
const ACCENT = [0xe9, 0xa5, 0x3f]
const BG_TOP = [0x0d, 0x0f, 0x14]
const BG_BOTTOM = [0x1a, 0x1f, 0x2b]

const lerp = (a, b, t) => a + (b - a) * t

// Rounded-square test (corner radius r, inset m).
function inRoundRect(x, y, m, r) {
  const lo = m
  const hi = SIZE - m
  if (x < lo || x > hi || y < lo || y > hi) return false
  const cx = x < lo + r ? lo + r : x > hi - r ? hi - r : x
  const cy = y < lo + r ? lo + r : y > hi - r ? hi - r : y
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

// Rounded rectangle with its own corners (not tied to the icon square).
function inBox(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x
  const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

// A screen (outline, on a short stand) with a play triangle on it: a terminal for watching.
const SCREEN = [100, 118, 412, 352]
const LINE = 20
function inScreen(x, y) {
  const [x0, y0, x1, y1] = SCREEN
  return inBox(x, y, x0, y0, x1, y1, 34) && !inBox(x, y, x0 + LINE, y0 + LINE, x1 - LINE, y1 - LINE, 16)
}
function inStand(x, y) {
  return inBox(x, y, 240, 352, 272, 392, 0) || inBox(x, y, 172, 384, 340, 406, 11)
}

// Play triangle, centred optically in the screen (shifted right a little).
const TRI = [
  [222, 178],
  [222, 292],
  [316, 235],
]
function inTriangle(x, y) {
  const [a, b, c] = TRI
  const s = (p, q) => (p[0] - x) * (q[1] - y) - (q[0] - x) * (p[1] - y)
  const d1 = s(a, b)
  const d2 = s(b, c)
  const d3 = s(c, a)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1))
for (let py = 0; py < SIZE; py++) {
  const rowStart = py * (SIZE * 4 + 1)
  raw[rowStart] = 0 // filter: none
  for (let px = 0; px < SIZE; px++) {
    let bgCov = 0
    let fgCov = 0
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const x = px + (sx + 0.5) / SS
        const y = py + (sy + 0.5) / SS
        if (inRoundRect(x, y, 16, 104)) {
          bgCov++
          if (inTriangle(x, y) || inScreen(x, y) || inStand(x, y)) fgCov++
        }
      }
    }
    const n = SS * SS
    const alpha = bgCov / n
    const t = py / (SIZE - 1)
    // Foreground colour over the gradient, weighted by foreground coverage within the shape.
    const f = bgCov ? fgCov / bgCov : 0
    const o = rowStart + 1 + px * 4
    for (let k = 0; k < 3; k++) {
      const bg = lerp(BG_TOP[k], BG_BOTTOM[k], t)
      raw[o + k] = Math.round(lerp(bg, ACCENT[k], f))
    }
    raw[o + 3] = Math.round(alpha * 255)
  }
}

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c >>> 0
}
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 6 // RGBA
// compression, filter, interlace = 0

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])

const out = join(dirname(fileURLToPath(import.meta.url)), 'icon.png')
writeFileSync(out, png)
console.log(`Wrote ${out} (${png.length} bytes)`)
