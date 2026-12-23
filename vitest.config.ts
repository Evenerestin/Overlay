import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/vitest.setup.ts'],
    server: {
      deps: {
        inline: ['@electron-toolkit/utils']
      }
    }
  }
})
