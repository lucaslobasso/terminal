import { describe, expect, it } from 'vitest'
import config from './app-config.json'
import text from '../shells/tizen/boot.js?raw'

// Installed TVs (shell 1, before transit-ui 0.2.0) keep their cached UI and rollback state under
// these names, and the old boot.js exposes window.__terminalShell; changing any of them strands
// those installs.
describe('app-config', () => {
  it('keeps the names installed TVs use', () => {
    expect(config.id).toBe('terminal')
    expect(config.dbName).toBe('terminal-ui')
    expect(config.stateKey).toBe('terminal.shell')
    expect(config.storagePrefix).toBe('terminal.')
    expect(config.tokenHeader).toBe('X-Terminal-Token')
    expect(config.wgtName).toBe('Terminal.wgt')
  })
  it('the vendored loader is shell 2 (transit 0.5.0) and takes these names', () => {
    const mod: { exports: { SHELL_VERSION: number; appConfig(c: unknown): unknown } | null } = { exports: null }
    new Function('module', text)(mod)
    const core = mod.exports!
    expect(core.SHELL_VERSION).toBe(2)
    expect(core.appConfig(config)).toEqual({ id: 'terminal', dbName: 'terminal-ui', stateKey: 'terminal.shell' })
  })
})
