import { describe, it, expectTypeOf } from 'vitest'
import type { ElectronAPI, FfmpegCheckResult } from '../../src/shared/types'

// Type-level only: window.api is undefined under jsdom. `npm run typecheck`
// fails if window.api ever goes back to `unknown` or `any`.
describe('window.api types', () => {
  it('is ElectronAPI', () => {
    expectTypeOf<Window['api']>().toEqualTypeOf<ElectronAPI>()
  })

  it('checkFfmpeg returns Promise<FfmpegCheckResult>', () => {
    expectTypeOf<Window['api']['checkFfmpeg']>().returns.toEqualTypeOf<Promise<FfmpegCheckResult>>()
  })
})
