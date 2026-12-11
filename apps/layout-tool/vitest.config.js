import { defineConfig } from 'vitest/config'

// The modules under test (elementUtils, clothoidUtils, switchUtils, …) are
// plain math on plain objects, and the one component with tests of its own is
// rendered to static markup — no DOM either way. Node is enough and keeps the
// suite fast. JSX is transformed with the automatic runtime — the same one the
// app builds with (@vitejs/plugin-react); esbuild's classic default would want
// React in scope, which no component imports.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    // The core's Rust module, which its functions run on (decision 0005).
    setupFiles: ['../../packages/core/test/setupNative.js'],
    include: ['src/**/*.test.js'],
    // Many tests run the core's module on whole data sets: seconds alone, more beside the other suites or on a
    // slower runner. 20 s instead of vitest's 5 s, so that only a test that hangs fails for its time.
    testTimeout: 20000,
  },
})
