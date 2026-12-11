import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as W from 'web-ifc'
import { decodeScene, modelScene, writeIfc } from '@rail-across/core/model3d'
import { bodiesOf, mapConversionOf } from './ifcRead'

/** A short straight track with a gradient in EPSG 25832. */
const project = {
  id: 'p', title: 'Probe', crs: 'EPSG:25832',
  tracks: [{
    id: 't1', name: 'Gleis 1', epsg: 25832,
    elements: [{ type: 'straight', startNode: [500000, 5700000], endNode: [500100, 5700000], length: 100, bearing: 100, station: 0 }],
    heights: [{ station: 0, z: 100 }, { station: 100, z: 100 }],
  }],
}

async function open(text) {
  const api = new W.IfcAPI()
  await api.Init()
  return { api, model: api.OpenModel(new TextEncoder().encode(text), { COORDINATE_TO_ORIGIN: false }) }
}

describe('IFC read into the 3D window', () => {
  it('lays the suite\'s own file back where it was written', async () => {
    const { text } = writeIfc(project, { now: '2026-12-09T00:00:00' })
    const { api, model } = await open(text)
    const map = mapConversionOf(api, W, model)
    expect(map.epsg).toBe(25832)
    const origin = [500000, 5700000, 100]
    const read = bodiesOf(api, W, model, { viewCrs: 25832, origin, mapper: () => null })
    expect(read.georeferenced).toBe(true)
    expect(read.elements).toBeGreaterThan(0)
    // The same bodies where the 3D window's own model has them.
    const box = (lists) => {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
      for (const positions of lists) {
        for (let k = 0; k < positions.length; k += 3) {
          for (let j = 0; j < 3; j++) { min[j] = Math.min(min[j], positions[k + j]); max[j] = Math.max(max[j], positions[k + j]) }
        }
      }
      return [...min, ...max]
    }
    const scene = decodeScene(modelScene(project, { plane: { epsg: 25832, origin } }))
    const own = box(scene.objects.filter(o => !o.instances).map(o => o.positions))
    const back = box(read.meshes.map(m => m.positions))
    own.forEach((v, i) => expect(back[i]).toBeCloseTo(v, 2))
    api.CloseModel(model)
  })

  it('reads the test village\'s file, as the model test writes it', async () => {
    const file = process.env.RA_IFC_IN
    if (!file) return
    const { api, model } = await open(readFileSync(file, 'utf8'))
    expect(bodiesOf(api, W, model, { viewCrs: 25832, origin: [690100, 5710000, 0], mapper: () => null }).elements).toBeGreaterThan(0)
  })
})
