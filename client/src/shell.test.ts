import { describe, expect, it } from 'vitest'
import { AUTO_CHECK_EVERY_MS, autoCheckDue, decideUpdate, parseManifest, toHex, verifyFile } from './shell'
import type { Manifest } from './shell'

const SHA = 'a'.repeat(64)
const raw = {
  version: 'abc123',
  built: 2000,
  shellMin: 1,
  files: [{ name: 'app.js', size: 10, sha256: SHA }, { name: 'app.css', size: 5, sha256: SHA }],
  fonts: ['FiraCode-400.woff2'],
}
const m = parseManifest(raw) as Manifest
const running = { shell: 1, version: 'old111', built: 1000, fonts: ['FiraCode-400.woff2'], bad: [] as string[] }
const auto = { manual: false, dismissed: null }

describe('parseManifest', () => {
  it('accepts a well-formed manifest', () => {
    expect(m.version).toBe('abc123')
    expect(m.files.length).toBe(2)
  })
  it('rejects missing files, bad hashes and odd versions', () => {
    expect(parseManifest(null)).toBeNull()
    expect(parseManifest({ ...raw, files: [raw.files[0]] })).toBeNull()
    expect(parseManifest({ ...raw, files: [{ name: 'app.js', size: 10, sha256: 'x' }, raw.files[1]] })).toBeNull()
    expect(parseManifest({ ...raw, files: [{ name: 'app.js', size: 0, sha256: SHA }, raw.files[1]] })).toBeNull()
    expect(parseManifest({ ...raw, version: '../x y' })).toBeNull()
    expect(parseManifest({ ...raw, shellMin: '1' })).toBeNull()
  })
  it('treats missing fonts as none', () => {
    expect((parseManifest({ ...raw, fonts: undefined }) as Manifest).fonts).toEqual([])
  })
})

describe('decideUpdate', () => {
  it('is current for the same version or an older server build', () => {
    expect(decideUpdate(m, { ...running, version: 'abc123' }, auto).kind).toBe('current')
    expect(decideUpdate(m, { ...running, built: 3000 }, auto).kind).toBe('current')
  })
  it('offers a newer version', () => {
    expect(decideUpdate(m, running, auto)).toEqual({ kind: 'update', version: 'abc123' })
  })
  it('asks for a reinstall when the shell is too old or a font is missing', () => {
    expect(decideUpdate({ ...m, shellMin: 2 }, running, auto).kind).toBe('reinstall')
    expect(decideUpdate({ ...m, fonts: ['New.woff2'] }, running, auto).kind).toBe('reinstall')
  })
  it('stays quiet on automatic checks for a dismissed or failed version, not on a manual one', () => {
    expect(decideUpdate(m, running, { manual: false, dismissed: 'abc123' }).kind).toBe('quiet')
    expect(decideUpdate(m, { ...running, bad: ['abc123'] }, auto).kind).toBe('quiet')
    expect(decideUpdate(m, running, { manual: true, dismissed: 'abc123' }).kind).toBe('update')
    expect(decideUpdate(m, { ...running, bad: ['abc123'] }, { manual: true, dismissed: null }).kind).toBe('update')
  })
  it('a dismissed version does not hide a newer one', () => {
    expect(decideUpdate(m, running, { manual: false, dismissed: 'older' }).kind).toBe('update')
  })
})

describe('autoCheckDue', () => {
  it('is due once per session, then every few hours', () => {
    expect(autoCheckDue(0, 5)).toBe(true)
    expect(autoCheckDue(1000, 1000 + AUTO_CHECK_EVERY_MS - 1)).toBe(false)
    expect(autoCheckDue(1000, 1000 + AUTO_CHECK_EVERY_MS)).toBe(true)
  })
})

describe('verifyFile', () => {
  const f = { name: 'app.js', size: 10, sha256: SHA }
  it('checks size and, when available, the hash', () => {
    expect(verifyFile(f, 10, SHA)).toBeNull()
    expect(verifyFile(f, 10, null)).toBeNull()
    expect(verifyFile(f, 9, SHA)).toMatch(/expected 10 bytes/)
    expect(verifyFile(f, 10, 'b'.repeat(64))).toMatch(/checksum/)
  })
  it('hex-encodes digests', () => {
    expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe('000fff')
  })
})
