// npm run local-server — builds the project server's router as a WebAssembly
// module (crates/server-wasm; decision 0028) and puts it in public/, where the
// local version's service worker loads it from (public/local-sw.js). SQLite
// comes compiled with it, which needs clang with the wasm32 target.
// RA_SERVER_WASM names a module file to take as it is.
//
//   node scripts/local-server.mjs
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const built = join(repo, 'target/wasm32-unknown-unknown/release/rail_across_server_wasm.wasm')
const target = resolve(here, '../public/local-server.wasm')

let source = process.env.RA_SERVER_WASM ? resolve(process.env.RA_SERVER_WASM) : null
if (!source) {
  try {
    // cargo as rustup installs it, where it is not on the PATH (a deploy's shell)
    const cargo = process.env.CARGO ?? (existsSync(join(homedir(), '.cargo/bin/cargo')) ? join(homedir(), '.cargo/bin/cargo') : 'cargo')
    execFileSync(cargo, ['build', '--release', '-p', 'rail-across-server-wasm', '--target', 'wasm32-unknown-unknown'], { cwd: repo, stdio: 'inherit' })
  } catch (err) {
    if (!existsSync(built)) {
      console.error(`could not build the local version's server in ${repo}: ${err.message}`)
      process.exit(1)
    }
    console.warn('cargo failed; taking the module built before')
  }
  source = built
}
copyFileSync(source, target)
console.log(`local server module: ${target}`)
