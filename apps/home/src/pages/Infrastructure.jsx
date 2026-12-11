import { useRef, useState } from 'react'
import { FEATURED_TOOLS, MORE_TOOLS, hashOf, toolOf, toolUrl } from '../modules'
import { ModuleIcon } from '../icons'
import ToolStack from './ToolStack'
import { api } from '../api'
import { useTexts } from '../i18n'
import { errorText, importErrorText } from '../useAction'
import { importedFiles, splitProjects } from '../projects'
import { chosenFile, FILE_ACCEPT } from '../download'
import { inLocalVersion } from '@rail-across/ui'
import { cloudBytes, uploadContainerClouds } from '../cloudImport'
import { prepareContainerClouds } from '../localCloudImport'
import { withCarriedVehicles } from '@rail-across/timetables/exchange'
import { catalogueEntries, createVehicle } from '../vehicleCatalogue'
import { splitDataUrl } from '../projectImages'
import ProjectCard from './projects/ProjectCard'
import { useLocalChanges } from '../localChanges'
import MembersDialog from './projects/MembersDialog'
import {
  BranchDialog, CopyTemplateDialog, DeleteProjectDialog, ExportDialog, NewProjectDialog, PairDialog, RenameProjectDialog, VariantDialog,
} from './projects/dialogs'

// How far a swipe has to go across the tabs to turn their page [px].
const SWIPE = 50

/**
 * The tools as tabs: large, each with its icon. The chosen one stands out and
 * the others are greyed — the projects below open in the chosen tool. A tool
 * that is not there yet can be chosen all the same, and says so below.
 *
 * Two pages side by side, one in sight: the main tools and "more", whose
 * marks it stacks; and, swiped in from the right, a way back and the further
 * tools. The page in sight is the one with the chosen tool, or the further
 * tools where the address asks for them (`more`); "more" and the way back
 * turn it, and so does a swipe across the tabs. "More" names the chosen tool
 * when it is one of those out of sight.
 */
function ToolTabs({ current, more }) {
  const { t, fill } = useTexts()
  const chosenTool = toolOf(current)
  const [page, setPage] = useState(() => (more || !chosenTool.featured ? 1 : 0))
  const touch = useRef(null)
  const tab = (tool) => {
    const chosen = tool.id === current
    return (
      <a key={tool.id} role="tab" aria-selected={chosen} href={hashOf({ page: 'infrastructure', tool: tool.id })}
        className={`ra-tab${chosen ? ' ra-tab-chosen' : ''}`}>
        <span className="ra-tile-icon"><ModuleIcon id={tool.id} /></span>
        <span className="ra-tile-name">{t(`tool_${tool.id}`)}</span>
        <span className="ra-tile-desc">{t(`tool_${tool.id}_desc`)}</span>
        {!tool.available && <span className="ui-badge">{fill('tool_soon', { n: tool.phase })}</span>}
      </a>
    )
  }
  const onTouchEnd = (e) => {
    const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX)
    if (dx < -SWIPE) setPage(1)
    if (dx > SWIPE) setPage(0)
    touch.current = null
  }
  return (
    <div className="ra-tabs-viewport" onTouchStart={e => { touch.current = e.touches[0].clientX }} onTouchEnd={onTouchEnd}>
      <div className="ra-tabs-track" style={{ '--ra-tabs-page': page }}>
        <div className="ra-tabs ra-tabs-main" role="tablist" inert={page !== 0}>
          {FEATURED_TOOLS.map(tab)}
          <button type="button" className="ra-tab ra-tab-nav ra-tab-more" onClick={() => setPage(1)}
            title={fill('tools_more_hint', { tools: MORE_TOOLS.map(tool => t(`tool_${tool.id}`)).join(', ') })}>
            <ToolStack tools={MORE_TOOLS} chosen={current} />
            <span className="ra-tile-name">{t('tools_more')}</span>
            <span className="ra-tile-desc">{MORE_TOOLS.map(tool => t(`tool_${tool.id}`)).join(' · ')}</span>
            {!chosenTool.featured && <span className="ra-more-chosen">{fill('tools_more_chosen', { tool: t(`tool_${chosenTool.id}`) })}</span>}
            <span className="ra-more-arrow" aria-hidden="true">→</span>
          </button>
        </div>
        <div className="ra-tabs ra-tabs-more" role="tablist" inert={page !== 1}>
          <button type="button" className="ra-tab ra-tab-nav ra-tab-back" onClick={() => setPage(0)}
            title={t('tools_back')} aria-label={t('tools_back')}>
            <span className="ra-more-arrow" aria-hidden="true">←</span>
            <ToolStack tools={FEATURED_TOOLS} chosen={current} vertical />
          </button>
          {MORE_TOOLS.map(tab)}
        </div>
      </div>
    </div>
  )
}

/**
 * The infrastructure editor: its three tools, a line, and the projects of the
 * suite's server — managed here for every tool, opened in the one chosen
 * above. A project is made here, or imported from a backup file (the only
 * place whole projects come in) — its timetables from a file beside it —,
 * exported, the two files again, renamed, given its editors and
 * deleted; its variants are branched, renamed and archived here. Working on
 * a variant, looking at it, its history, comparing and merging two are the
 * tool's: they open in it (toolUrl), and the tool sends one back here.
 *
 * Each user sees the projects they created or were added to, an admin sees
 * all (decision 127). Below them the templates, read-only for everyone: an
 * admin imports them from a backup file, everyone looks at one and copies it
 * as a project of their own, its timetables with it. Signed in one always is here: the server shows
 * the sign-in page before the suite.
 */
export default function Infrastructure({ toolId, more = false, user, projects, onReload = async () => {} }) {
  const texts = useTexts()
  const { t, fill } = texts
  const tool = toolOf(toolId)
  const toolName = t(`tool_${tool.id}`)
  const [dialog, setDialog] = useState(null)      // { kind, project?, variant?, template? }
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [showArchived, setShowArchived] = useState(false)
  const importRef = useRef(null)
  const templateRef = useRef(null)
  const { regular, templates } = splitProjects(projects.list)
  const isAdmin = user?.role === 'admin'
  const storage = toolUrl(tool, { action: 'storage' })
  const localChanges = useLocalChanges()

  const done = async () => { setDialog(null); await onReload() }
  const say = (text) => { setError(null); setNotice(text) }

  // A backup file: every project in it becomes a server project of its own —
  // for an admin, from the templates' button, a template —, its picture
  // uploaded on the way. A file of timetables chosen with it brings them
  // along, into each; alone, it goes into a project from the Fahrplan-Sim.
  const handleImport = (template) => async (e) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (!files.length) return
    say(null)
    let incoming, chosen
    try {
      chosen = await Promise.all(files.map(chosenFile))
      incoming = importedFiles(chosen)
    } catch (err) {
      setError(importErrorText(texts, err))
      return
    }
    const { projects: made, vehicles } = incoming
    let { timetables } = incoming
    if (!made.length) { setError(t('import_timetables_alone')); return }
    try {
      // The vehicles the file carries that the catalogue lacks, made in it first.
      let added = []
      if (vehicles.length) ({ timetables, added } = await withCarriedVehicles(timetables, vehicles, { entries: await catalogueEntries(), create: createVehicle }))
      // A container the server made carries the project's point clouds: they go into the project made of it.
      const withClouds = []
      for (const p of made) {
        const record = { ...p.record }
        const picture = splitDataUrl(p.image)
        if (picture) record.imageHash = (await api.uploadImage(picture.mime, picture.data)).hash
        const created = await api.createProject({ title: p.title, description: p.description, payload: record, timetables, ...(template ? { template: true } : {}) })
        const container = chosen[p.from]?.container
        if (container?.clouds?.clouds?.length && created?.projectId) withClouds.push({ projectId: created.projectId, container })
      }
      const imported = fill(template ? 'templates_imported' : 'projects_imported', { n: made.length })
      const withTimetables = timetables.length ? `${imported} ${fill('imported_timetables', { n: timetables.length })}` : imported
      let text = added.length ? `${withTimetables} ${fill('vehicles_added', { n: added.length, names: added.map(a => a.name).join(', ') })}` : withTimetables
      say(text)
      const cloudCount = withClouds.reduce((n, w) => n + w.container.clouds.clouds.length, 0)
      // The local version (decisions 0028, 0030) prepares them in this browser, as far as they fit.
      if (cloudCount && inLocalVersion()) {
        const taken = [], tooBig = [], noRoom = []
        try {
          for (const { projectId, container } of withClouds) {
            const r = await prepareContainerClouds({
              projectId, container,
              onProgress: ({ index, count, name, share }) => say(`${text} ${fill('importing_clouds_local', { name, i: index + 1, n: count, pct: Math.round(share * 100) })}`),
            })
            taken.push(...r.taken)
            tooBig.push(...r.tooBig)
            noRoom.push(...r.noRoom)
          }
        } catch (err) {
          text = `${text} ${fill('import_clouds_failed', { error: err.code ? errorText(t, err.code) : err.message })}`
        }
        if (taken.length) text = `${text} ${fill('imported_clouds_local', { n: taken.length })}`
        if (tooBig.length) text = `${text} ${fill('import_clouds_local_too_big', { names: tooBig.join(', ') })}`
        if (noRoom.length) text = `${text} ${fill('import_clouds_local_no_room', { names: noRoom.join(', ') })}`
      }
      else if (cloudCount && !(user?.role === 'admin' || user?.canEditClouds)) text = `${text} ${fill('import_clouds_not_allowed', { n: cloudCount })}`
      else if (cloudCount) {
        const mb = (b) => (b / 1e6).toFixed(0)
        const total = withClouds.reduce((n, w) => n + cloudBytes(w.container.clouds), 0)
        let before = 0, uploaded = 0
        try {
          for (const { projectId, container } of withClouds) {
            uploaded += await uploadContainerClouds({
              projectId, container,
              onProgress: ({ sent }) => say(`${text} ${fill('importing_clouds', { sent: mb(before + sent), total: mb(total) })}`),
            })
            before += cloudBytes(container.clouds)
          }
          text = `${text} ${fill('imported_clouds', { n: uploaded })}`
        } catch (err) {
          text = `${text} ${fill('import_clouds_failed', { error: errorText(t, err.code) })}`
        }
      }
      say(text)
    } catch (err) {
      setError(errorText(t, err.code))
    }
    await onReload()
  }

  const card = (p) => (
    <ProjectCard key={p.id} project={p} user={user} tool={tool} showArchived={showArchived} localChanges={localChanges}
      onDialog={(d) => { say(null); setDialog(d) }} />
  )

  return (
    <main className="home-main">
      <a className="ui-link ra-back" href="#/">← {t('back')}</a>
      <h2 className="ra-page-title">{t('module_infrastructure')}</h2>
      {/* Anew where the address asks for the further tools, so the page in sight follows it. */}
      <ToolTabs key={more ? 'more' : 'main'} current={tool.id} more={more} />
      <hr className="ra-rule" />

      <div className="home-section-head">
        <h2>{t('projects')}</h2>
        <div className="home-section-actions">
          <input ref={importRef} type="file" accept={FILE_ACCEPT} multiple hidden onChange={handleImport(false)} />
          <button type="button" className="ui-btn ui-btn-primary" onClick={() => { say(null); setDialog({ kind: 'new' }) }}>{t('project_new')}</button>
          <button type="button" className="ui-btn" onClick={() => importRef.current?.click()}>{t('project_import')}</button>
        </div>
      </div>
      <div className={`ra-mode${tool.available ? '' : ' ra-mode-off'}`}>
        <span className="ra-mode-icon"><ModuleIcon id={tool.id} /></span>
        <span className="ra-mode-text">{fill(tool.available ? 'opens_in' : 'opens_not_yet', { tool: toolName })}</span>
        {storage && <a className="ui-link" href={storage}>{fill('tool_storage', { tool: toolName })}</a>}
      </div>

      {error && <p className="ui-error ra-line" role="alert">{error}</p>}
      {notice && <p className="ui-ok" role="status">{notice}</p>}
      {projects.error && <p className="ui-error" role="alert">{t('projects_error')}</p>}
      {!projects.list && !projects.error && <p className="ui-muted">{t('projects_loading')}</p>}
      {projects.list && regular.length === 0 && <p className="ui-muted">{t('projects_empty')}</p>}
      <ul className="home-projects">
        {regular.map(card)}
      </ul>
      {projects.list?.some(p => p.variants?.some(v => v.archived)) && (
        <label className="ui-check ra-archived-toggle">
          <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} />
          {t('show_archived')}
        </label>
      )}

      <section className="ra-section">
        <div className="home-section-head">
          <h2>{t('templates')}</h2>
          {isAdmin && (
            <div className="home-section-actions">
              <input ref={templateRef} type="file" accept={FILE_ACCEPT} multiple hidden onChange={handleImport(true)} />
              <button type="button" className="ui-btn ui-btn-primary" onClick={() => templateRef.current?.click()}>{t('template_import')}</button>
            </div>
          )}
        </div>
        <p className="ui-muted">{t('templates_intro')}</p>
        {projects.list && templates.length === 0 && <p className="ui-muted">{t('templates_empty')}</p>}
        <ul className="home-projects">
          {templates.map(card)}
        </ul>
      </section>

      {dialog?.kind === 'new' && <NewProjectDialog template={Boolean(dialog.template)} onCancel={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'rename' && <RenameProjectDialog project={dialog.project} onCancel={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'export' && <ExportDialog project={dialog.project} onCancel={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeleteProjectDialog project={dialog.project} onCancel={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'members' && (
        <MembersDialog project={dialog.project} onClose={async (changed) => { setDialog(null); if (changed) await onReload() }} />
      )}
      {dialog?.kind === 'copy' && (
        <CopyTemplateDialog project={dialog.project} onCancel={() => setDialog(null)}
          onDone={async (made) => { await done(); say(fill(made.timetables ? 'template_copied' : 'template_copied_alone', { title: made.project?.title ?? '', n: made.timetables })) }} />
      )}
      {dialog?.kind === 'branch' && <BranchDialog project={dialog.project} onCancel={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'variant' && <VariantDialog variant={dialog.variant} onCancel={() => setDialog(null)} onDone={done} />}
      {(dialog?.kind === 'compare' || dialog?.kind === 'merge') && (
        <PairDialog kind={dialog.kind} project={dialog.project} toolName={toolName} onCancel={() => setDialog(null)}
          onChoose={(from, to) => location.assign(toolUrl(tool, { project: dialog.project.id, action: dialog.kind, from, to }))} />
      )}
    </main>
  )
}
