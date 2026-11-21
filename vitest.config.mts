import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    // Explicit, not left to the default: the preload tests read mock.calls[0]
    // and rely on spies being cleared before each test
    clearMocks: true,
    setupFiles: ['src/renderer/src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}']
  }
})
