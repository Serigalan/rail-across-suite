import { defineConfig } from 'vitest/config'

// Components are rendered to static markup — no DOM, no WebGL. JSX with the
// automatic runtime, as the apps' builds have it.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['@rail-across/core/test/setupNative.js'],
  },
})
