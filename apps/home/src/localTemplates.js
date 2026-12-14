import { fileText } from '@rail-across/core/document'
import { importedFiles } from './projects'
import { createImported } from './createImported'

// The templates the local version brings (decision 0028), as the desktop app
// brings its own (crates/desktop, seed_templates): made templates of the project
// server in this browser once per database — one deleted stays deleted. The
// files lie in the site (public/templates/), kept by the service worker as
// every file of it.

/** Test data, to try the suite on. */
const TEST_DATA = 'Testdaten, anhand von Luftbildern nachgebaut – nur für Testzwecke, keine Planungsdaten. '
  + 'Test data, rebuilt from aerial images – for tests only, not planning data.'

export const LOCAL_TEMPLATES = [
  { file: 'templates/pek-halle-koennern.railacross', title: 'PEK Halle-Könnern (Testdaten)', description: TEST_DATA },
]

/** Where the databases are noted that have had their templates. */
export const SEEDED_KEY = 'rail-across-local-templates'

/** The database's mark: its one local user is made with it. */
const databaseOf = (user) => `${user.id}:${user.createdAt}`

const seededList = (storage) => {
  try { return JSON.parse(storage.getItem(SEEDED_KEY) ?? '[]') } catch { return [] }
}

/**
 * The local version's templates made, where this database has not had them
 * yet and has none of their titles. Resolves how many were made; false where
 * there was nothing to do. `user` is /api/me's, `list` the projects as
 * /api/projects gives them.
 */
export async function seedLocalTemplates({ user, list }, deps = {}) {
  const {
    storage = globalThis.localStorage,
    fetchBytes = async (path) => {
      const res = await fetch(new URL(path, document.baseURI))
      if (!res.ok) throw new Error(`${path}: ${res.status}`)
      return new Uint8Array(await res.arrayBuffer())
    },
    create = createImported,
    lock = (fn) => (globalThis.navigator?.locks ? globalThis.navigator.locks.request(SEEDED_KEY, fn) : fn()),
  } = deps
  if (!user?.local || !user.browser || !list || !storage) return false
  const database = databaseOf(user)
  if (seededList(storage).includes(database)) return false
  // One tab of the local version at a time: two opened at once make them once.
  return lock(async () => {
    const seeded = seededList(storage)
    if (seeded.includes(database)) return false
    let made = 0
    for (const t of LOCAL_TEMPLATES) {
      if (list.some(p => p.template && p.title === t.title)) continue
      const text = fileText(await fetchBytes(t.file))
      await create(importedFiles([{ name: t.file, text }]), { template: true, title: t.title, description: t.description })
      made += 1
    }
    storage.setItem(SEEDED_KEY, JSON.stringify([...seeded, database]))
    return made
  })
}
