import { mkdirSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { loadNativeFile } from '@rail-across/core/native/node'

if (process.env.RA_NATIVE !== '0') loadNativeFile()

// The server keeps 5 GiB of its disk free (DISK_RESERVE, crates/server/src/clouds)
// and refuses a point cloud below that with 507. The tests' databases and clouds
// lie in the temp directory; where that is smaller (a tmpfs /tmp), they go to
// target/tmp-tests of the repository instead — os.tmpdir() reads TMPDIR, and the
// server the tests start inherits it.
const NEEDED = 6 * 1024 ** 3
const free = (dir) => { const s = statfsSync(dir); return s.bavail * s.bsize }
if (free(tmpdir()) < NEEDED) {
  const dir = resolve(import.meta.dirname, '../../target/tmp-tests')
  mkdirSync(dir, { recursive: true })
  if (free(dir) >= NEEDED) process.env.TMPDIR = dir
  else console.warn(`less than 6 GiB free for the tests' files (${tmpdir()}, ${dir}): the point cloud tests answer 507`)
}
