// The projects of the infrastructure as the suite manages them, whichever
// tool works on them: the list with its templates, each project's tree of
// variants, who may change what, and the backup files a project goes out
// and comes in as — its timetables in a file beside. All of it is the
// server's, the core's and the timetables'; nothing here knows a tool.
import { CONTAINER_EXTENSION, fileParts, isProjectFile, projectFile } from '@rail-across/core/document'
import { parseProjectsPayload, PayloadError, projectDocument, withImportSystem } from '@rail-across/core/project'
import { isTimetablesData, timetablesOf } from '@rail-across/timetables/exchange'

const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), 'de', { sensitivity: 'base' })

/** The projects and the templates apart, each by title. */
export function splitProjects(projects) {
  const list = [...(projects ?? [])].sort(byTitle)
  return { regular: list.filter(p => !p.template), templates: list.filter(p => p.template) }
}

/** Variants in tree order, each with its depth under the variant it was branched off. */
export function variantTree(variants) {
  const children = new Map()
  for (const v of variants) {
    const key = v.parentVariantId ?? null
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(v)
  }
  const ids = new Set(variants.map(v => v.id))
  const out = []
  const walk = (parent, depth) => {
    for (const v of children.get(parent) ?? []) {
      out.push({ variant: v, depth })
      walk(v.id, depth + 1)
    }
  }
  walk(null, 0)
  // A variant whose parent is not listed (archived away) starts a tree of its own.
  for (const v of variants) if (v.parentVariantId && !ids.has(v.parentVariantId)) { out.push({ variant: v, depth: 0 }); walk(v.id, 1) }
  return out
}

/**
 * What a user may do with a project (decision 127): its admin edits
 * everything, and deletes it; its creator deletes a project that is no
 * template. A template is read-only for everyone: an admin names and deletes
 * it, everyone looks at it and copies it as a project of their own.
 */
export function rightsOf(project, user) {
  const admin = user?.role === 'admin'
  return {
    canEdit: !project.template,
    canRename: admin || !project.template,
    canDelete: admin || (!project.template && project.createdBy?.id === user?.id),
  }
}

/** Whether a variant is only looked at — a template's own, for everyone. */
export const readOnlyVariant = (variant, rights) => !rights.canEdit && !variant.parentVariantId

/**
 * The two variants a comparison or a merge starts with: a variant's parent
 * and the variant — a merge goes from the parent into it by default, a
 * comparison the same way round. Ids, or undefined where there are none.
 */
export function pairDefaults(variants) {
  const byId = new Map(variants.map(v => [v.id, v]))
  const child = variants.find(v => v.parentVariantId && byId.has(v.parentVariantId)) ?? variants[1] ?? variants[0]
  return {
    from: child?.parentVariantId && byId.has(child.parentVariantId) ? child.parentVariantId : variants[0]?.id,
    to: child?.id ?? variants[0]?.id,
  }
}

/**
 * The projects of a backup file, each as the server takes it — { title,
 * description, record, image } with its picture (a data URL) apart, for it is
 * uploaded first. Throws { code: 'import_version' | 'import_invalid' }, or {
 * code: 'import_apart', apart } for a file whose plans do not hold together
 * (apartPlans).
 */
function importedProjects(text, fileName = '') {
  let incoming, data
  try {
    data = JSON.parse(text)
    // a file rail-across-1.0 brings its infrastructure as a part (decision 0006)
    incoming = parseProjectsPayload(isProjectFile(data) ? fileParts(data).infra : data).projects
  } catch (err) {
    const apart = err instanceof PayloadError && err.code === 'invalid_payload' ? apartPlans(err.details, data) : null
    if (apart) throw Object.assign(new Error('import_apart'), { code: 'import_apart', apart })
    const code = err instanceof PayloadError && err.code === 'unsupported_version' ? 'import_version' : 'import_invalid'
    throw Object.assign(new Error(code), { code })
  }
  return incoming.map(p => {
    const { image, id: _id, ...record } = withImportSystem(p)
    return {
      title: p.title || fileName.replace(/\.railacross(\.json)?$|\.json$/i, ''),
      description: p.description ?? '',
      record,
      image: image ?? null,
    }
  })
}

/** A breach of a plan that does not hold together, as the door words it: where, whose, which element, what. */
const APART = /^\/(?:domains\/\w+\/collections\/(\w+)\/(\d+)(?:\/horizontalAlignment)?|(kmLines)): (?:(.+?), )?element (\d+): (?:ends ([\d.]+) mm from where the next begins|a kink after an? \w+)$/

/**
 * Why a file is refused, where it is only that plans in it do not hold
 * together — a gap or a kink between elements, which a file saved before core
 * 6.0 may have and the door no longer takes (the imports fit such plans, a
 * file is read as it is): [{ collection, index, name, element, mm }], `mm` null
 * for a kink, `name` taken from the file where the door names none. Null where
 * anything else was found too.
 */
export function apartPlans(details, data = null) {
  if (!details?.length) return null
  const found = details.map(d => APART.exec(d))
  if (found.some(m => !m)) return null
  const infra = isProjectFile(data) ? fileParts(data).infra : data
  return found.map(([, collection = null, index = null, kmLines, name, element, mm]) => {
    const i = index == null ? null : Number(index)
    const own = collection && i != null ? infra?.domains?.core?.collections?.[collection]?.[i]
      ?? infra?.domains?.civil?.collections?.[collection]?.[i] : null
    return {
      collection: collection ?? kmLines, index: i, name: name ?? own?.name ?? null,
      element: Number(element), mm: mm == null ? null : Number(mm),
    }
  })
}

/**
 * The files chosen to import ([{ name, text }]), each told by what it holds:
 * the projects of the backup files, and the timetables of the operations
 * files — or files of timetables of before — beside them ([{ name, data }]),
 * which come with those projects, with the vehicles they carry ([{ key, hash,
 * vehicle }]). Throws as importedProjects does, or { code:
 * 'timetables_invalid' | 'timetables_version' } for a file of timetables that
 * is not one to read.
 */
export function importedFiles(files) {
  const projects = []
  const timetables = []
  const vehicles = []
  for (const [from, { name, text }] of files.entries()) {
    let data = null
    try { data = JSON.parse(text) } catch { /* not JSON: importedProjects says so */ }
    // a file rail-across-1.0 may hold both: its project, and its timetables beside
    if (isTimetablesData(data) || (isProjectFile(data) && data.operations)) {
      const read = timetablesOf(data)
      timetables.push(...read.timetables)
      vehicles.push(...read.vehicles)
    }
    // `from`: which of the files it came from, for what else that file carries (its clouds)
    if (!isTimetablesData(data)) projects.push(...importedProjects(text, name).map(p => ({ ...p, from })))
  }
  return { projects, timetables, vehicles }
}

/**
 * A variant's head as a backup file, the file rail-across-1.0 (decision 0006): self-contained, the picture embedded (a data URL, or none)
 * instead of its hash on the server, the project's operations beside where
 * given (an operations document, operationsFile).
 */
export function exportedDocument(record, { title, image = null, operations = null }) {
  const { imageHash: _hash, ...rest } = record
  const infra = projectDocument({ ...rest, title, ...(image ? { image } : {}) })
  return projectFile({ infra, operations }, { savedAt: new Date().toISOString() })
}

/** The name a backup file is saved under. */
export const exportFileName = (project, variant) => `${project.title} – ${variant.name}${CONTAINER_EXTENSION}`
