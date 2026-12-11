import { useEffect, useState } from 'react'
import { operationsFile } from '@rail-across/timetables/exchange'
import { catalogueEntries } from '../../vehicleCatalogue'
import { api, blobUrl } from '../../api'
import { download, downloadUrl } from '../../download'
import { Dialog, FormDialog } from '../../Dialog'
import { Button } from '@rail-across/ui'
import { useAction } from '../../useAction'
import { useTexts } from '../../i18n'
import { exportedDocument, exportFileName, pairDefaults } from '../../projects'
import { PROJECT_IMAGES, projectImagePicture, splitDataUrl } from '../../projectImages'
import ImagePicker from './ImagePicker'

// The dialogs of the projects: a new one, its title and description, a
// backup file of a variant and the project's timetables beside it, a variant branched off, renamed or archived, a
// project deleted — and the two variants a tool compares or merges. Each
// calls `onDone` once the server has it, so the list is read again.

const liveVariants = (project) => project.variants.filter(v => !v.archived)

function VariantSelect({ label, variants, value, onChange }) {
  return (
    <label className="ui-field">
      <span>{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}>
        {variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
    </label>
  )
}

/** A new project — or, for an admin, a new template —, its picture uploaded first. */
export function NewProjectDialog({ template = false, onCancel, onDone }) {
  const { t } = useTexts()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [picture, setPicture] = useState({ kind: 'none' })
  const { busy, error, run } = useAction()
  const submit = () => run(async () => {
    if (!title.trim()) return
    const preset = picture.kind === 'preset' ? PROJECT_IMAGES.find(i => i.key === picture.key) : null
    const image = preset ? await projectImagePicture(preset)
      : picture.kind === 'file' ? splitDataUrl(picture.dataUrl) : null
    let payload
    if (image) {
      const { hash } = await api.uploadImage(image.mime, image.data)
      payload = { tracks: [], switches: [], platforms: [], imageHash: hash }
    }
    await api.createProject({ title: title.trim(), description: description.trim(), template, ...(payload ? { payload } : {}) })
    await onDone()
  })
  return (
    <FormDialog title={t(template ? 'project_new_template_title' : 'project_new_title')} submitLabel={t('project_create')}
      busy={busy} canSubmit={Boolean(title.trim())} error={error} onCancel={onCancel} onSubmit={submit}>
      <label className="ui-field">
        <span>{t('project_field_title')} *</span>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder={t('project_field_title_placeholder')} required />
      </label>
      <label className="ui-field">
        <span>{t('project_field_description')}</span>
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} placeholder={t('project_field_description_placeholder')} />
      </label>
      <ImagePicker value={picture} onChange={setPicture} disabled={busy} />
    </FormDialog>
  )
}

/** A project's title and description. */
export function RenameProjectDialog({ project, onCancel, onDone }) {
  const { t } = useTexts()
  const [title, setTitle] = useState(project.title)
  const [description, setDescription] = useState(project.description ?? '')
  const { busy, error, run } = useAction()
  return (
    <FormDialog title={t('project_rename')} submitLabel={t('save')} busy={busy} canSubmit={Boolean(title.trim())} error={error} onCancel={onCancel}
      onSubmit={() => run(async () => { await api.patchProject(project.id, { title: title.trim(), description: description.trim() }); await onDone() })}>
      <label className="ui-field">
        <span>{t('project_field_title')} *</span>
        <input value={title} onChange={e => setTitle(e.target.value)} required />
      </label>
      <label className="ui-field">
        <span>{t('project_field_description')}</span>
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} />
      </label>
    </FormDialog>
  )
}

async function imageAsDataUrl(hash) {
  const res = await fetch(blobUrl(hash), { credentials: 'same-origin' })
  if (!res.ok) return null
  const blob = await res.blob()
  return await new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

/**
 * The head of one variant as a self-contained backup file, its picture
 * embedded — and, where the project has timetables, those of the Fahrplan-Sim
 * in a file beside it, unless left out.
 */
/** How often the export asks how far the container is [ms]. */
const CONTAINER_POLL_MS = 1000

export function ExportDialog({ project, onCancel, onDone }) {
  const { t, fill } = useTexts()
  const variants = liveVariants(project)
  const [variantId, setVariantId] = useState(variants[0]?.id ?? '')
  const [timetables, setTimetables] = useState([])
  const [withTimetables, setWithTimetables] = useState(true)
  const [clouds, setClouds] = useState([])
  const [withClouds, setWithClouds] = useState(true)
  const [made, setMade] = useState(null)     // the container being made: { status, progress }
  const { busy, error, run } = useAction()
  useEffect(() => {
    let live = true
    // Without them the backup file goes out all the same.
    api.timetables(project.id).then(r => { if (live) setTimetables(r.timetables ?? []) }, () => {})
    // The clouds that have an export file go along where wanted, in a container the server makes.
    api.clouds(project.id).then(r => { if (live) setClouds((r.clouds ?? []).filter(c => c.status === 'ready' && c.export)) }, () => {})
    return () => { live = false }
  }, [project.id])
  const cloudsGo = withClouds && clouds.length > 0
  /** Save the file; with the clouds, each as its export file is kept (LAZ, or Draco where uploaded so). */
  const save = () => run(async () => {
    const { payload, variant } = await api.head(variantId)
    const image = payload.imageHash ? await imageAsDataUrl(payload.imageHash) : null
    // one file: the variant, and the project's operations in it where they go along (rail-across-1.0)
    const operations = withTimetables && timetables.length ? operationsFile(timetables, await catalogueEntries()) : null
    const file = exportedDocument(payload, { title: project.title, image, operations })
    const name = exportFileName(project, variant)
    if (!cloudsGo) download(file, name)
    else {
      // The server's jobs make it — minutes for big clouds —; asked after each second, then fetched.
      let { container } = await api.makeContainer(project.id, { file, clouds: clouds.map(c => c.id) })
      setMade(container)
      while (container.status === 'queued' || container.status === 'running') {
        await new Promise(resolve => setTimeout(resolve, CONTAINER_POLL_MS))
        container = (await api.container(project.id, container.id)).container
        setMade(container)
      }
      if (container.status !== 'ready') {
        setMade(null)
        throw Object.assign(new Error(container.error ?? 'container_failed'), { code: 'container_failed' })
      }
      downloadUrl(api.containerUrl(project.id, container.id, name))
    }
    onDone()
  })
  const exportMb = clouds.reduce((n, c) => n + (c.export?.bytes ?? 0), 0) / 1e6
  const compressedClouds = clouds.filter(c => c.export?.encoding === 'draco').length
  return (
    <Dialog title={t('project_export_title')} onClose={onCancel} busy={busy} onSubmit={save}
      actions={<>
        <Button onClick={onCancel} disabled={busy}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy}>{t('project_export')}</Button>
      </>}>
      <VariantSelect label={t('variant')} variants={variants} value={variantId} onChange={setVariantId} />
      {timetables.length > 0 && (
        <label className="ui-check">
          <input type="checkbox" checked={withTimetables} onChange={e => setWithTimetables(e.target.checked)} />
          {fill('project_export_timetables', { n: timetables.length })}
        </label>
      )}
      {clouds.length > 0 && (
        <label className="ui-check">
          <input type="checkbox" checked={withClouds} onChange={e => setWithClouds(e.target.checked)} />
          {fill('project_export_clouds', { n: clouds.length, mb: exportMb.toFixed(exportMb < 10 ? 1 : 0) })}
        </label>
      )}
      {cloudsGo && <p className="ui-muted">{fill('project_export_clouds_text', { draco: compressedClouds, laz: clouds.length - compressedClouds })}</p>}
      {busy && cloudsGo && (
        <p className="ui-muted" role="status">
          {made?.status === 'running' ? fill('project_export_progress', { p: Math.round((made.progress ?? 0) * 100) })
            : made?.status === 'queued' ? t('project_export_queued') : t('project_export_making')}
        </p>
      )}
      {error && <p className="ui-error" role="alert">{error}</p>}
    </Dialog>
  )
}

/** A new variant branched off one of the project's variants, at its head. */
export function BranchDialog({ project, onCancel, onDone }) {
  const { t } = useTexts()
  const variants = liveVariants(project)
  const [name, setName] = useState('')
  const [from, setFrom] = useState(variants[0]?.id ?? '')
  const { busy, error, run } = useAction()
  return (
    <FormDialog title={t('branch_title')} submitLabel={t('branch_submit')} busy={busy} canSubmit={Boolean(name.trim())} error={error} onCancel={onCancel}
      onSubmit={() => run(async () => { await api.branch(project.id, { name: name.trim(), fromVariant: from }); await onDone() })}>
      <label className="ui-field">
        <span>{t('branch_name')} *</span>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="2030" required />
      </label>
      <VariantSelect label={t('branch_from')} variants={variants} value={from} onChange={setFrom} />
    </FormDialog>
  )
}

/**
 * A template copied as a project of one's own: its name — the template's
 * until changed —, and the variant whose head it starts with where the
 * template has more than one. Its timetables come with it.
 */
export function CopyTemplateDialog({ project, onCancel, onDone }) {
  const { t } = useTexts()
  const variants = liveVariants(project).filter(v => !v.parentVariantId)
  const [title, setTitle] = useState(project.title)
  const [from, setFrom] = useState(variants[0]?.id ?? '')
  const { busy, error, run } = useAction()
  return (
    <FormDialog title={t('template_copy_title')} submitLabel={t('template_copy')} busy={busy} canSubmit={Boolean(title.trim() && from)} error={error} onCancel={onCancel}
      onSubmit={() => run(async () => { const made = await api.copyProject(project.id, { title: title.trim(), variant: from }); await onDone(made) })}>
      <p className="ui-muted">{t('template_copy_text')}</p>
      <label className="ui-field">
        <span>{t('project_field_title')} *</span>
        <input value={title} onChange={e => setTitle(e.target.value)} required />
      </label>
      {variants.length > 1 && <VariantSelect label={t('variant')} variants={variants} value={from} onChange={setFrom} />}
    </FormDialog>
  )
}

/** A variant renamed, or archived (and taken back). */
export function VariantDialog({ variant, onCancel, onDone }) {
  const { t } = useTexts()
  const [name, setName] = useState(variant.name)
  const [archived, setArchived] = useState(Boolean(variant.archived))
  const { busy, error, run } = useAction()
  return (
    <FormDialog title={t('variant_edit')} submitLabel={t('save')} busy={busy} canSubmit={Boolean(name.trim())} error={error} onCancel={onCancel}
      onSubmit={() => run(async () => { await api.patchVariant(variant.id, { name: name.trim(), archived }); await onDone() })}>
      <label className="ui-field">
        <span>{t('variant_name')}</span>
        <input value={name} onChange={e => setName(e.target.value)} required />
      </label>
      <label className="ui-check">
        <input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />
        {t('variant_archived')}
      </label>
    </FormDialog>
  )
}

/** A project deleted with all its variants, once asked. */
export function DeleteProjectDialog({ project, onCancel, onDone }) {
  const { t, fill } = useTexts()
  const { busy, error, run } = useAction()
  return (
    <FormDialog title={fill('project_delete_confirm', { title: project.title })} submitLabel={t('project_delete')} danger
      busy={busy} error={error} onCancel={onCancel}
      onSubmit={() => run(async () => { await api.deleteProject(project.id); await onDone() })} />
  )
}

/**
 * Two variants of a project for the tool: the two states it compares
 * (earlier, later), or the source whose changes it merges into the target.
 * `onChoose(from, to)` goes on to the tool.
 */
export function PairDialog({ kind, project, toolName, onCancel, onChoose }) {
  const { t, fill } = useTexts()
  const variants = liveVariants(project)
  const start = pairDefaults(variants)
  const [from, setFrom] = useState(start.from)
  const [to, setTo] = useState(start.to)
  const merge = kind === 'merge'
  return (
    <FormDialog title={t(merge ? 'merge_title' : 'compare_title')} submitLabel={fill('in_tool', { action: t(merge ? 'merge' : 'compare'), tool: toolName })}
      busy={false} canSubmit={Boolean(from && to && from !== to)} onCancel={onCancel} onSubmit={() => onChoose(from, to)}>
      {merge && <p className="ui-muted">{t('merge_desc')}</p>}
      <VariantSelect label={t(merge ? 'merge_source' : 'compare_before')} variants={variants} value={from} onChange={setFrom} />
      <VariantSelect label={t(merge ? 'merge_target' : 'compare_after')} variants={variants} value={to} onChange={setTo} />
    </FormDialog>
  )
}
