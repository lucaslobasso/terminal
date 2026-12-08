import { describe, expect, it } from 'vitest'
import { isCodecErrorDetails } from './types'

describe('isCodecErrorDetails', () => {
  it('matches the hls.js codec errors only', () => {
    expect(isCodecErrorDetails('bufferAddCodecError')).toBe(true)
    expect(isCodecErrorDetails('bufferIncompatibleCodecsError')).toBe(true)
    expect(isCodecErrorDetails('manifestIncompatibleCodecsError')).toBe(true)
    expect(isCodecErrorDetails('fragLoadError')).toBe(false)
    expect(isCodecErrorDetails('')).toBe(false)
  })
})
