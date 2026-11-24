import { describe, it, expect } from 'vitest'
import { resolve } from 'path'
import { toAbsolutePath } from '../../src/main/paths'

// Expected values go through `resolve` so the tests pass on Windows too, where
// `/Users/me/in.mp4` resolves to `C:\Users\me\in.mp4`.
describe('toAbsolutePath', () => {
  it('accepts an absolute path', () => {
    expect(toAbsolutePath('/Users/me/in.mp4')).toBe(resolve('/Users/me/in.mp4'))
  })

  it('normalizes . and .. segments and repeated separators', () => {
    expect(toAbsolutePath('/Users/me/./clips/../in.mp4')).toBe(resolve('/Users/me/in.mp4'))
    expect(toAbsolutePath('/Users//me/in.mp4')).toBe(resolve('/Users/me/in.mp4'))
  })

  it('rejects a relative path', () => {
    expect(toAbsolutePath('in.mp4')).toBeNull()
    expect(toAbsolutePath('./in.mp4')).toBeNull()
  })

  it('rejects a path containing a NUL byte', () => {
    expect(toAbsolutePath('/Users/me/in\0.mp4')).toBeNull()
  })

  it('rejects UNC and device paths', () => {
    expect(toAbsolutePath('\\\\server\\share\\a.mp4')).toBeNull()
    expect(toAbsolutePath('//server/share/a.mp4')).toBeNull()
    expect(toAbsolutePath('\\\\?\\C:\\a.mp4')).toBeNull()
    expect(toAbsolutePath('\\\\.\\C:\\a.mp4')).toBeNull()
  })
})
