import { withCarriedVehicles } from '@rail-across/timetables/exchange'
import { api } from './api'
import { catalogueEntries, createVehicle } from './vehicleCatalogue'
import { splitDataUrl } from './projectImages'

/**
 * The projects of files read for import (importedFiles) made projects of the
 * server: the vehicles they carry that the catalogue lacks made in it first,
 * each picture uploaded, the timetables with every project. `template` makes
 * them templates; `title`, `description` and `variantName` stand for the
 * files' own.
 * Resolves `{ made: [{ projectId, from }], timetables, added }` — `added` the
 * vehicles made in the catalogue.
 */
export async function createImported({ projects, timetables, vehicles }, { template = false, title, description, variantName } = {}, deps = {}) {
  const { createProject = api.createProject, uploadImage = api.uploadImage, entries = catalogueEntries, create = createVehicle } = deps
  let added = []
  if (vehicles.length) ({ timetables, added } = await withCarriedVehicles(timetables, vehicles, { entries: await entries(), create }))
  const made = []
  for (const p of projects) {
    const record = { ...p.record }
    const picture = splitDataUrl(p.image)
    if (picture) record.imageHash = (await uploadImage(picture.mime, picture.data)).hash
    const created = await createProject({
      title: title ?? p.title, description: description ?? p.description, payload: record, timetables,
      ...(template ? { template: true } : {}), ...(variantName ? { variantName } : {}),
    })
    made.push({ projectId: created?.projectId ?? null, from: p.from })
  }
  return { made, timetables, added }
}
