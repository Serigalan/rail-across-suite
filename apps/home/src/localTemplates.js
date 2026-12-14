import { fileText } from '@rail-across/core/document'
import { importedFiles } from './projects'
import { createImported } from './createImported'

// The templates the local packages bring — the local version in the browser
// (decision 0028) and the desktop app (crates/desktop): made templates of their
// project server once per database, so that one deleted stays deleted. A
// template of the same title already there is left as it is, and the file's is
// made once that one is gone. The files lie in the site (public/templates/).

/** Test data, to try the suite on. */
const TEST_DATA = 'Testdaten, anhand von Luftbildern nachgebaut – nur für Testzwecke, keine Planungsdaten. '
  + 'Test data, rebuilt from aerial images – for tests only, not planning data.'

export const LOCAL_TEMPLATES = [
  { file: 'templates/pek-halle-koennern.railacross', title: 'PEK Halle-Könnern (Testdaten)', description: TEST_DATA, variantName: 'Bestand' },
]

/** Where the templates are noted each database has had made: `<database>|<file>`. */
export const SEEDED_KEY = 'rail-across-local-templates'

/** The database's mark: its one local user is made with it. */
const databaseOf = (user) => `${user.id}:${user.createdAt}`

const seededList = (storage) => {
  try { return JSON.parse(storage.getItem(SEEDED_KEY) ?? '[]') } catch { return [] }
}

/**
 * The local package's templates made, those this database has not had made
 * yet and has none of their title. Resolves how many were made; false where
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
  if (!user?.local || !list || !storage) return false
  const mark = (t) => `${databaseOf(user)}|${t.file}`
  const due = (seeded) => LOCAL_TEMPLATES.filter(t => !seeded.includes(mark(t)) && !list.some(p => p.template && p.title === t.title))
  if (!due(seededList(storage)).length) return false
  // One page of the suite at a time: two opened at once make them once.
  return lock(async () => {
    const seeded = seededList(storage)
    let made = 0
    for (const t of due(seeded)) {
      const text = fileText(await fetchBytes(t.file))
      await create(importedFiles([{ name: t.file, text }]), { template: true, title: t.title, description: t.description, variantName: t.variantName })
      seeded.push(mark(t))
      storage.setItem(SEEDED_KEY, JSON.stringify(seeded))
      made += 1
    }
    return made
  })
}
