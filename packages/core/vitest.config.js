import { defineConfig } from 'vitest/config'

// The core is plain computation on plain objects: Node is enough. Its
// WebAssembly module is loaded first where it is built (decision 0005).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.js', 'test/**/*.test.js'],
    setupFiles: ['./test/setupNative.js'],
    // Many tests run the core's module on whole data sets: seconds alone, more beside the other suites or on a
    // slower runner. 20 s instead of vitest's 5 s, so that only a test that hangs fails for its time.
    testTimeout: 20000,
  },
})
