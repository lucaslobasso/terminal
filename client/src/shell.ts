// In-app updates of the TV UI. The packaged app's boot loader (shells/tizen/boot.js) starts the
// cached UI or the bundled one and exposes itself as window.__terminalShell; this module reads
// it, checks the Terminal server's /tv/manifest.json and installs a newer UI into the loader's
// cache. On the web (no loader) everything here is inert.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ManifestFile {
  name: string
  size: number
  sha256: string
}

export interface Manifest {
  version: string
  built: number
  shellMin: number
  files: ManifestFile[]
  fonts: string[]
}

/** What the boot loader exposes (see boot.js). */
export interface ShellInfo {
  shell: number
  bundled: { version: string; built: number; fonts?: string[] }
  source: 'cached' | 'bundled' | null
  version: string | null
  built: number
  rolledBack: string | null
  bad: string[]
  ready(): void
  install(rec: { version: string; built: number; shellMin: number; js: string; css: string }): Promise<void>
  clear(): Promise<void>
}

export function shellInfo(): ShellInfo | null {
  const s = (window as any).__terminalShell
  return s && typeof s.shell === 'number' && typeof s.install === 'function' ? (s as ShellInfo) : null
}

/** Tells the loader the UI is up, so a freshly installed version counts as good. */
export function markReady(): void {
  const s = shellInfo()
  if (!s) return
  try {
    s.ready()
  } catch (e) {
    // an old or odd loader: nothing to confirm
  }
}

/** "shell 1 · UI 840e027ccb69 (cached)" for Settings. */
export function describeShell(s: ShellInfo): string {
  return 'shell ' + s.shell + ' · UI ' + (s.version || '?') + ' (' + (s.source === 'cached' ? 'updated' : 'bundled') + ')'
}

// ---- pure logic ---------------------------------------------------------------------------

/** A manifest as served, checked field by field; null when unusable. */
export function parseManifest(raw: unknown): Manifest | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as any
  if (typeof m.version !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(m.version)) return null
  if (typeof m.built !== 'number' || typeof m.shellMin !== 'number' || !Array.isArray(m.files)) return null
  const files: ManifestFile[] = []
  for (const f of m.files) {
    if (!f || typeof f.name !== 'string' || typeof f.size !== 'number' || f.size <= 0) return null
    if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return null
    files.push({ name: f.name, size: f.size, sha256: f.sha256 })
  }
  const names = files.map((f) => f.name)
  if (names.indexOf('app.js') < 0 || names.indexOf('app.css') < 0) return null
  const fonts = Array.isArray(m.fonts) ? m.fonts.filter((x: unknown) => typeof x === 'string') : []
  return { version: m.version, built: m.built, shellMin: m.shellMin, files, fonts }
}

export type UpdateDecision =
  | { kind: 'current' }
  | { kind: 'update'; version: string }
  | { kind: 'reinstall'; version: string }
  /** Nothing to say on an automatic check (dismissed this session, or it failed before). */
  | { kind: 'quiet' }

/**
 * What a check of the server's manifest means. `manual` is the Settings button: it always
 * answers, also for a version that was dismissed or failed to start before.
 */
export function decideUpdate(
  m: Manifest,
  s: { shell: number; version: string | null; built: number; fonts: string[]; bad: string[] },
  opts: { manual: boolean; dismissed: string | null },
): UpdateDecision {
  // Same UI, or the server's is older (a newer .wgt was installed): the loader would not start it.
  if (m.version === s.version || m.built <= s.built) return { kind: 'current' }
  const fontsMissing = m.fonts.some((f) => s.fonts.indexOf(f) < 0)
  const decision: UpdateDecision = m.shellMin > s.shell || fontsMissing
    ? { kind: 'reinstall', version: m.version }
    : { kind: 'update', version: m.version }
  if (!opts.manual && (opts.dismissed === m.version || s.bad.indexOf(m.version) >= 0)) return { kind: 'quiet' }
  return decision
}

export const AUTO_CHECK_DELAY_MS = 5000
export const AUTO_CHECK_EVERY_MS = 6 * 60 * 60 * 1000

/** An automatic check is due on the first chance of a session, then every few hours. */
export function autoCheckDue(lastCheck: number, now: number): boolean {
  return lastCheck <= 0 || now - lastCheck >= AUTO_CHECK_EVERY_MS
}

/** Hex of an ArrayBuffer (SHA-256 digests). */
export function toHex(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  let out = ''
  for (let i = 0; i < b.length; i++) out += (b[i] < 16 ? '0' : '') + b[i].toString(16)
  return out
}

/**
 * Checks a download against its manifest entry. The hash is checked when SubtleCrypto works
 * here (`digest` is null when it does not: some engines hide it outside secure contexts).
 */
export function verifyFile(f: ManifestFile, size: number, digest: string | null): string | null {
  if (size !== f.size) return f.name + ': expected ' + f.size + ' bytes, got ' + size
  if (digest !== null && digest !== f.sha256) return f.name + ': checksum does not match'
  return null
}

// ---- network ------------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 8000
const DOWNLOAD_TIMEOUT_MS = 60000

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(what + ' timed out')), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}

function tvUrl(server: string, name: string): string {
  return server.replace(/\/+$/, '') + '/tv/' + name
}

export async function fetchManifest(server: string): Promise<Manifest> {
  const res = await withTimeout(fetch(tvUrl(server, 'manifest.json') + '?t=' + Date.now(), { cache: 'no-store' }), FETCH_TIMEOUT_MS, 'Update check')
  if (res.status === 404) throw new Error('This Terminal server does not offer TV updates')
  if (!res.ok) throw new Error('Update check failed (' + res.status + ')')
  const m = parseManifest(await res.json())
  if (!m) throw new Error('The server sent an unreadable update manifest')
  return m
}

async function sha256Hex(buf: ArrayBuffer): Promise<string | null> {
  try {
    const subtle = window.crypto && window.crypto.subtle
    if (!subtle) return null
    return toHex(await subtle.digest('SHA-256', buf))
  } catch (e) {
    return null
  }
}

async function download(server: string, m: Manifest, name: string): Promise<string> {
  const f = m.files.filter((x) => x.name === name)[0]
  const res = await withTimeout(fetch(tvUrl(server, name) + '?v=' + encodeURIComponent(m.version), { cache: 'no-store' }), DOWNLOAD_TIMEOUT_MS, 'Download')
  if (!res.ok) throw new Error('Download of ' + name + ' failed (' + res.status + ')')
  const buf = await res.arrayBuffer()
  const problem = verifyFile(f, buf.byteLength, await sha256Hex(buf))
  if (problem) throw new Error(problem)
  return new TextDecoder('utf-8').decode(buf)
}

/** Downloads, verifies and stores the UI of `m`; reload afterwards to start it. */
export async function installUpdate(server: string, m: Manifest): Promise<void> {
  const s = shellInfo()
  if (!s) throw new Error('Updates need the TV app')
  const js = await download(server, m, 'app.js')
  const css = await download(server, m, 'app.css')
  await s.install({ version: m.version, built: m.built, shellMin: m.shellMin, js, css })
}
