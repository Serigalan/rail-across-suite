import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkDocument, fromDocument, toDocument } from './door.js'
import { validateProject } from '../project/index.js'

// The desktop app's template PEK Halle-Könnern (Testdaten), rebuilt from aerial
// pictures and in the repository (README): a whole line at full size, which
// the CI has — unlike the planning data set the tests of pekFixture.js read
// where it is at hand.
const TEMPLATE = new URL('../../../../crates/desktop/templates/pek-halle-koennern.railacross.json', import.meta.url)
const template = () => JSON.parse(readFileSync(TEMPLATE, 'utf8'))

describe('the desktop app\'s template PEK Halle-Könnern', () => {
  it('passes the door and is read as a record with its whole net', () => {
    const record = fromDocument(checkDocument(template()))
    expect(record.tracks).toHaveLength(28)
    expect(record.switches).toHaveLength(16)
    expect(record.platforms).toHaveLength(13)
  })

  it('has no error, and as warnings only arcs whose stated length is not their chord\'s', () => {
    const { errors, warnings } = validateProject(fromDocument(checkDocument(template())))
    expect(errors).toEqual([])
    expect(new Set(warnings.map(w => w.code))).toEqual(new Set(['chain_length']))
  })

  it('goes out through the door again as it came in', () => {
    const record = fromDocument(checkDocument(template()))
    const again = fromDocument(checkDocument(toDocument(record)))
    expect(again.tracks).toEqual(record.tracks)
    expect(again.switches).toEqual(record.switches)
    expect(again.platforms).toEqual(record.platforms)
  })
})
