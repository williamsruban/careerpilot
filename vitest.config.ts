import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/unit/setup.ts'],
    // argon2id is deliberately slow (~2.5s at 64 MiB, t=3), so the auth
    // tests need more headroom than the default 5s.
    testTimeout: 30_000,
    reporters: 'default',
  },
})
