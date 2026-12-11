import { writeIfc } from '@rail-across/core/model3d'

/** A file name of the project's title, without what file systems refuse. */
export const ifcFileName = (title) => `${(title || 'Projekt').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Projekt'}.ifc`

/** A text as a file the browser saves — in the desktop app into its export folder. */
function save(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-step' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * The model as it is shown — `project` with the `domains` being edited, on
 * `day` where given — written as an IFC 4.3 file and saved:
 * `{ file, counts, notes }` (writeIfc's report). `kinds` the kinds of body
 * written (their keys; absent: all), `alignments` false leaves the
 * alignments out. `save` false only writes it.
 */
export function exportIfc({ project, domains, day, title, version, kinds, alignments, save: saving = true }) {
  const file = ifcFileName(title ?? project?.title)
  const out = writeIfc(project, { domains, day, version, kinds, alignments, fileName: file, now: new Date().toISOString().slice(0, 19) })
  if (saving) save(out.text, file)
  return { file, counts: out.counts, notes: out.notes, text: out.text }
}

/** What the report says, counted: { alignments, elements, notWritten, defaulted }. */
export function ifcSummary({ counts = {}, notes = [] }) {
  const alignments = counts.IfcAlignment ?? 0
  const elements = Object.entries(counts).filter(([k]) => k !== 'IfcAlignment' && k !== 'IfcRailwayPart').reduce((n, [, v]) => n + v, 0)
  return {
    alignments,
    elements,
    notWritten: notes.filter(n => n.code === 'not_written').length,
    defaulted: notes.filter(n => n.code === 'defaulted').length,
  }
}
