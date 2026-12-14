import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileParts, fileText, fromDocument, toDocument } from '@rail-across/core/document'
import { validateProject } from '@rail-across/core/project'

// The template the suite's local packages bring (public/templates/,
// localTemplates.js): test data, rebuilt from aerial pictures and in the
// repository — a whole line at full size, which the CI has, unlike the
// planning data set the core's tests of pekFixture.js read where it is at hand.
const TEMPLATE = new URL('../public/templates/pek-halle-koennern.railacross', import.meta.url)
const parts = () => fileParts(JSON.parse(fileText(new Uint8Array(readFileSync(TEMPLATE)))))

describe('the local packages\' template PEK Halle-Könnern', () => {
  it('is a file rail-across-1.0 whose parts pass their doors: the infrastructure with its whole net, the operation', () => {
    const { infra, operations } = parts()
    const record = fromDocument(infra)
    expect(record.tracks).toHaveLength(28)
    expect(record.switches).toHaveLength(16)
    expect(record.platforms).toHaveLength(13)
    expect(Object.keys(operations.domains).sort()).toEqual(['timetables', 'vehicles'])
  })

  it('has neither error nor warning', () => {
    const { errors, warnings } = validateProject(fromDocument(parts().infra))
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
  })

  it('goes out through the door again as it came in', () => {
    const record = fromDocument(parts().infra)
    const again = fromDocument(toDocument(record))
    expect(again.tracks).toEqual(record.tracks)
    expect(again.switches).toEqual(record.switches)
    expect(again.platforms).toEqual(record.platforms)
  })
})
