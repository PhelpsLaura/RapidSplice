import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    // Explicit, not left to the default: the preload tests read mock.calls[0]
    // and rely on spies being cleared before each test
    clearMocks: true,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    // `include` lists every source file, so files no test imports still show (at 0%)
    coverage: { provider: 'v8', include: ['src/**/*.{ts,tsx}'], reporter: ['text', 'html'] }
  }
})
