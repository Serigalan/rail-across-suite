import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The directory of the real data sets the repository does not hold — the PEK
 * planning data, the Verm.ESN files and point clouds of line 5550: RA_TESTDATA,
 * else ~/.rail-across/testdata (CONTRIBUTING.md). A test that needs one of them
 * is skipped where it is not there, as in the CI.
 */
export const TESTDATA = process.env.RA_TESTDATA || join(homedir(), '.rail-across', 'testdata')

/** A file of the data sets, by its name. */
export const testdataFile = (...parts) => join(TESTDATA, ...parts)
