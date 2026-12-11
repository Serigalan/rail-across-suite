import { describe, it, expect } from 'vitest'
import { buildReferenceAxis } from '@rail-across/core/survey'
import { openStoredProject, saveReferenceAxis, hasUncommitted, commitProject, closeStoredProject } from '../../storage'
import { fitReferenceElements } from './importFit'
import { built, optimizer } from '../../test/optimizerModule'

// A reference axis read from a survey whose joints lie a few millimetres apart (decision 0023): kept as it was
// read, the project's document refused it — the import said "imported", the working copy stayed "not
// committed". Its elements fitted to hold together first, it is kept.

const E = 4415700, N = 5644200
// Two straights, the second beginning 2.5 mm beside where the first ends.
const elements = [
  { elementType: 'straight', bearing: 90, length: 100, startNode: [E, N], endNode: [E + 100, N] },
  { elementType: 'straight', bearing: 90, length: 100, startNode: [E + 100, N + 0.0025], endNode: [E + 200, N + 0.0025] },
]
const axisOf = (els) => buildReferenceAxis({ name: 'A1', epsg: 5678, elements: els, startStation: 0, gradient: null, heightEpsg: null })
const open = () => openStoredProject({ project: { id: 'p', tracks: [], switches: [] }, save: async () => {} })

describe('a reference axis from a survey with joints apart', () => {
  it('as read, cannot be kept — and the commit says why', async () => {
    open()
    saveReferenceAxis(axisOf(elements))
    const err = await commitProject().catch(e => e)
    expect(err?.message).toBe('not_kept')
    expect(hasUncommitted()).toBe(true)
    expect(err.detail).toMatch(/referenceAxes\/0: A1, element 0: ends 2\.5 mm/)
    await closeStoredProject()
  })

  it.skipIf(!built)('fitted to hold together first, is kept', async () => {
    const fit = await fitReferenceElements([{ id: 'a', name: 'A1', epsg: 5678, elements }], { run: async (op, request) => optimizer(op, request) })
    // Within the survey's few millimetres, the two straights are one now.
    const fitted = fit.elements.get('a')
    expect(fitted.reduce((sum, el) => sum + el.length, 0)).toBeCloseTo(200, 2)
    open()
    saveReferenceAxis(axisOf(fitted))
    await commitProject()
    expect(hasUncommitted()).toBe(false)
    await closeStoredProject()
  })
})
