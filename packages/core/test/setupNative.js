import { afterEach } from 'vitest'
import { loadNativeFile } from '../src/native/node.js'

// Tests run on the core's Rust module (decision 0005): the functions that have
// moved there have no JavaScript any more. Every vitest of the repository that
// reaches the core loads it here (setupFiles). RA_NATIVE=0 leaves it out, for
// the core's own tests of what is still JavaScript alone.
if (process.env.RA_NATIVE !== '0' && !loadNativeFile()) {
  throw new Error('the core\'s module is not built: npm run wasm in packages/core')
}

// The module's calls run synchronously, some for seconds (a turnout area works all its variants out). A
// worker that runs test after test of them without a turn of its event loop never reads vitest's answers
// to what it reported meanwhile, and after a minute vitest fails the run ("Timeout calling onTaskUpdate")
// though every test passed. A moment's wait after each test lets the answers in.
afterEach(() => new Promise(resolve => setTimeout(resolve, 5)))
