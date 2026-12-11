import { Suspense, createContext, lazy, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button, ConfirmDialog, FitIcon, FormDialog, IconButton, LANGUAGE_NAMES, LANGUAGES, Message, Option, Panel as UiPanel, Rail, RailBrand,
  RailButton, RailDivider, RailRow, RedoIcon, Section, SelectField, Shell, Tabs, TextField, UndoIcon, WorkingCopyBar, Workspace, commitActions, CommitFoot, leavePage, useLeaveDraft, useUnloadGuard,
} from '@rail-across/ui'
import { mergeProject } from '@rail-across/core/merge'
import { noiseDefaults } from '@rail-across/core/noise'
import { stationsOf } from '@rail-across/running-times'
import { BUILT_IN } from '@rail-across/vehicles'
import { localChangeCount } from '@rail-across/working-copy'
import { ModelSection, openViewer } from '@rail-across/model3d'
import { useTexts } from './i18n.js'
import { api } from './api.js'
import { projectsUrl } from './suite.js'
import { freshCopy, keepCopy } from './workingCopy.js'
import { netLines, planeAt, planePoint } from './model/net.js'
import {
  GROUPS, PERIODS, USES, checkNoise, countOf, domainOf, newDirection, newReceiver, placeId, put, recordOf, reverseOf, totalOf, withCount, without,
} from './model/noise.js'
import { wayOf } from './model/study.js'
import { runStudy } from './model/studyJob.js'
import PlanView, { DEFAULT_BASEMAP, NO_BASEMAP } from './PlanView.jsx'
import { EMISSION_CLASSES, USE_COLORS } from './model/look.js'
import { AssumptionsIcon, HomeIcon, LogoIcon, PlanIcon, ReceiverIcon, ResultIcon, SettingsIcon, TrainsIcon } from './icons.jsx'

// The plan export brings jsPDF and the plan model: loaded when it is first opened.
const PlanPanel = lazy(() => import('./PlanPanel.jsx'))
const PlanPreview = lazy(() => import('@rail-across/plan').then(m => ({ default: m.PlanPreview })))

const BASEMAP_KEY = 'rail-across-noise-basemap'

/** The basemap chosen last in this browser, else the light one. */
function keptBasemap() {
  try { return localStorage.getItem(BASEMAP_KEY) ?? DEFAULT_BASEMAP } catch { return DEFAULT_BASEMAP }
}
function keepBasemap(id) {
  try { localStorage.setItem(BASEMAP_KEY, id) } catch { /* the light one next time */ }
}

/** The assumptions proposed, or none where the core's module is missing (the study then says so). */
function defaultSettings() {
  try { return noiseDefaults().settings } catch { return null }
}

/**
 * Working on the noise study of a variant (noise 1.0, decision 0016): the
 * rail on the left — the train numbers by direction, the receivers, the
 * result, the assumptions, at its foot undo and redo, the way back and the
 * settings —, the panel of the one chosen, and the plan of the net with the
 * receivers, the noise barriers of the civil layer and, once computed, the
 * emission at the rail. A receiver is set by a click on the plan.
 *
 * Every change is a step (undo, redo) and is kept at once in the variant's
 * working copy in this browser — the one the other tools work on too. Checking
 * in sends the copy to the project server; updating brings in what others
 * checked in; discarding makes the copy the server's head again. The core is
 * the Layout-Tool's, the noise barriers the Civil-Tool's: this tool reads them
 * and writes its layer alone.
 */
// The foot of every panel where something is changed: Verwerfen and Committen (decision 0017), given by the editor.
const FootContext = createContext(null)
/** A panel of the tool: the suite's, with the foot of what is not committed where the tab changes something. */
function Panel(props) {
  const foot = useContext(FootContext)
  return <UiPanel {...props} foot={props.foot ?? foot} />
}

export default function Editor({ project, variant, head, copy: opened, readOnly }) {
  const { t, language, setLanguage } = useTexts()
  const [copy, setCopy] = useState(() => opened ?? freshCopy(head))
  const [history, setHistory] = useState(() => ({ past: [], now: domainOf(copy.project), future: [] }))
  const [section, setSection] = useState('trains')
  // What is chosen: { collection, id }.
  const [selection, setSelection] = useState(null)
  const [form, setForm] = useState({ from: null, to: null })
  const [use, setUse] = useState(USES[0])
  // Setting points on the plan: { kind: 'new' } or { kind: 'move', id }.
  const [picking, setPicking] = useState(null)
  const [period, setPeriod] = useState('day')
  // The study: { status: 'busy' | 'done' | 'failed', result, error, record, domain }.
  const [study, setStudy] = useState(null)
  const [notice, setNotice] = useState(null)
  // The plan export's preview over the workspace: { plan, filenameBase }, or null.
  const [preview, setPreview] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [busy, setBusy] = useState(false)
  const [fitKey, setFitKey] = useState(0)
  const [basemap, chooseBasemap] = useState(keptBasemap)
  const setBasemap = (id) => { chooseBasemap(id); keepBasemap(id) }
  const settings = useMemo(defaultSettings, [])

  const domain = history.now
  const record = copy.project
  const current = useMemo(() => recordOf(record, domain), [record, domain])
  const tracks = useMemo(() => record.tracks ?? [], [record])
  const lines = useMemo(() => netLines(tracks), [tracks])
  const stations = useMemo(() => stationsOf(record), [record])
  const findings = useMemo(() => checkNoise(domain, stations), [domain, stations])
  // What is committed is the copy, kept in the working copy; what is changed in the page since, the draft —
  // kept nowhere until it is committed. Checking in sends what is committed.
  const changes = useMemo(() => (readOnly ? 0 : localChangeCount(copy)), [readOnly, copy])
  const drafted = useMemo(() => (readOnly ? 0 : localChangeCount({ basePayload: copy.project, project: current })), [readOnly, copy, current])
  const barriers = record.noiseBarriers ?? []
  const result = study?.result ?? null
  const levels = useMemo(() => new Map((result?.receivers ?? []).map(r => [r.id, r])), [result])
  const stale = !!result && (study.record !== record || study.domain !== domain)

  // Leaving the page with changes not committed asks first: they are in no working copy yet.
  useUnloadGuard(drafted > 0)

  /** A change of the domain: one step. */
  const change = (fn) => {
    if (readOnly) return
    setHistory(h => ({ past: [...h.past, h.now], now: fn(h.now), future: [] }))
  }
  /**
   * A step through the history. Taken from a committed state it is committed with it — its button confirmed it
   * (decision 0017): an undo of a committed change leaves nothing to commit. Taken while something is not
   * committed, it stays so.
   */
  const travel = (move) => {
    const next = move(history)
    if (next === history) return
    setHistory(next)
    if (readOnly || drafted > 0) return
    const kept = { ...copy, project: recordOf(record, next.now) }
    setCopy(kept)
    keepCopy(variant.id, kept)
  }
  const undo = () => travel(h => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1), future: [h.now, ...h.future] } : h))
  const redo = () => travel(h => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h))

  /** The copy from now on, kept at once, its domain the one worked on. */
  const adopt = (next) => {
    setCopy(next)
    keepCopy(variant.id, next)
    setHistory(h => ({ past: [...h.past, h.now], now: domainOf(next.project), future: [] }))
  }

  /** What was changed in the page, committed: into the working copy, kept. */
  const commit = () => {
    const next = { ...copy, project: current }
    setCopy(next)
    setNotice({ tone: 'ok', text: t('committed') })
    return keepCopy(variant.id, next)
  }
  /** Committen at a panel's foot: what is changed committed, setting on the plan ended. */
  const commitAll = () => { setPicking(null); return commit() }
  /**
   * A change a button confirmed — laid out with *Anlegen*, deleted after asking — committed with it (decision
   * 0017), what else is open going with it. What is edited in place waits for Committen at the foot.
   */
  const confirmed = (fn) => {
    if (readOnly) return
    const now = fn(history.now)
    setHistory(h => ({ past: [...h.past, h.now], now, future: [] }))
    const next = { ...copy, project: recordOf(record, now) }
    setCopy(next)
    keepCopy(variant.id, next)
  }

  /** What was changed since the last commit thrown away — a step an undo takes back. */
  const dropDraft = () => {
    setDialog(null)
    change(() => domainOf(copy.project))
    setNotice({ tone: 'info', text: t('draft_discarded') })
  }

  const SECTION_OF = { directions: 'trains', receivers: 'receivers' }
  const select = (sel) => {
    setSelection(sel)
    if (sel && section !== 'result') setSection(SECTION_OF[sel.collection])
  }

  // A click on the plan while points are set: a new receiver there, or the chosen one moved there.
  const pick = (ll) => {
    const epsg = planeAt(lines, ll)
    if (!epsg) return
    if (picking?.kind === 'move') {
      const r = domain.collections.receivers.find(o => o.id === picking.id)
      if (r) {
        const moved = newReceiver(r.use, planePoint(ll, epsg), epsg)
        change(d => put(d, 'receivers', { ...r, position: moved.position, epsg }))
      }
      setPicking(null)
      return
    }
    const r = newReceiver(use, planePoint(ll, epsg), epsg)
    change(d => put(d, 'receivers', r))
    setSelection({ collection: 'receivers', id: r.id })
  }

  const addDirection = () => {
    const from = stations.find(s => s.id === form.from), to = stations.find(s => s.id === form.to)
    if (!from || !to || from.id === to.id) return
    const d = newDirection(from, to)
    confirmed(dm => put(dm, 'directions', d))
    setForm({ from: null, to: null })
    setSelection({ collection: 'directions', id: d.id })
  }

  const compute = async () => {
    const at = { record, domain }
    setStudy(s => ({ ...s, ...at, status: 'busy' }))
    try {
      const answer = await runStudy({ record, domain, settings: settings ?? {} })
      setStudy({ ...at, status: 'done', result: answer })
    } catch (err) {
      if (err?.name === 'AbortError') return
      setStudy({ ...at, status: 'failed', error: err.code ?? 'internal', detail: err.message })
    }
  }

  // Keys: undo and redo; Esc ends setting points; Delete asks to delete the chosen.
  const keys = useRef(null)
  keys.current = { undo, redo, escape: () => setPicking(null), remove: () => selection && !readOnly && setDialog({ kind: 'delete', ...selection }) }
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea, [role="dialog"]')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); keys.current.undo() }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); keys.current.redo() }
      else if (e.key === 'Escape') keys.current.escape()
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); keys.current.remove() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── the server: checking in, updating, discarding ──

  /** What others checked in, merged into the working copy; true where it was taken. */
  const bringIn = async (theirs) => {
    const remaps = await api.remaps(theirs.revision.id, copy.base.id)
    const merged = mergeProject({ base: copy.basePayload, mine: copy.project, theirs: theirs.record, remapsMine: copy.idLog, remapsTheirs: remaps })
    if (merged.conflicts.length) { setNotice({ tone: 'error', text: t('conflict') }); return false }
    adopt({ base: theirs.revision, basePayload: theirs.record, project: merged.merged, idLog: copy.idLog })
    return true
  }

  const checkIn = async (message) => {
    const res = await api.checkIn(variant.id, { base: copy.base.id, message, record: copy.project, remaps: copy.idLog })
    setDialog(null)
    if (res.revision) {
      adopt({ base: res.revision, basePayload: copy.project, project: copy.project, idLog: [] })
      setNotice({ tone: 'ok', text: t('check_in_done', { n: res.revision.number }) })
    } else if (res.refused) {
      setNotice({ tone: 'error', text: t('check_in_refused', { n: res.refused.length }) })
    } else if (await bringIn(await api.revision(res.stale.id))) {
      setNotice({ tone: 'info', text: t('check_in_stale') })
    }
  }

  const update = async () => {
    setBusy(true)
    try {
      const theirs = await api.head(variant.id)
      if (theirs.revision.id === copy.base.id) setNotice({ tone: 'ok', text: t('up_to_date') })
      else if (await bringIn(theirs)) setNotice({ tone: 'info', text: t('updated', { n: theirs.revision.number }) })
    } catch (err) {
      setNotice({ tone: 'error', text: t('load_failed', { error: err.code ?? String(err) }) })
    } finally {
      setBusy(false)
    }
  }

  const discard = async () => {
    setDialog(null)
    setBusy(true)
    try {
      adopt(freshCopy(await api.head(variant.id)))
      setNotice({ tone: 'info', text: t('discarded') })
    } catch (err) {
      setNotice({ tone: 'error', text: t('load_failed', { error: err.code ?? String(err) }) })
    } finally {
      setBusy(false)
    }
  }

  const chosen = selection && domain.collections[selection.collection]?.find(o => o.id === selection.id)
  const stationName = (place) => stations.find(s => s.id === placeId(place))?.name ?? t('unknown_place')
  const directionName = (d) => d?.name || `${stationName(d?.from)} → ${stationName(d?.to)}`
  const receiverName = (r) => r?.name || t('receiver_label', { use: t(`use_${r?.use}`), n: domain.collections.receivers.findIndex(o => o.id === r?.id) + 1 })
  const way = useMemo(
    () => (chosen && selection.collection === 'directions' ? wayOf(record, stations, chosen).path ?? null : null),
    [chosen, selection, record, stations],
  )
  const props = { domain, stations, stationName, directionName, receiverName, readOnly, t, settings, levels, findings }
  const edit = (collection) => (obj) => change(d => put(d, collection, obj))
  const ask = () => setDialog({ kind: 'delete', ...selection })
  const back = () => setSelection(null)
  /**
   * Another tab: a change lives only while its tab is open (decision 0017) — leaving with one not committed asks in
   * the suite's dialog: committed or thrown away, or the tab stays. `then` runs once the tab is open.
   */
  /**
   * The plan's title block, the project's and every tool's (decision 0031): kept in the working copy at once, as
   * typing pauses — not a step of the domain.
   */
  const saveHeader = (planHeader) => {
    if (readOnly) return false
    const kept = { ...copy, project: { ...copy.project, planHeader } }
    setCopy(kept)
    keepCopy(variant.id, kept)
    return true
  }
  const leave = useLeaveDraft(language)
  const go = (name, then) => {
    const enter = () => { setSection(name); then?.() }
    if (name !== section && drafted) leave.ask({ onCommit: commitAll, onDiscard: dropDraft, go: enter })
    else enter()
  }
  // Back to the start page: asked the same way, the browser not asking again.
  const home = () => {
    const away = () => leavePage(projectsUrl())
    if (drafted) leave.ask({ onCommit: commitAll, onDiscard: dropDraft, go: away })
    else away()
  }
  const open = (name) => () => go(name, () => { setSelection(null); setPicking(null) })
  const counts = { errors: findings.errors.length, warnings: findings.warnings.length }

  const panel = section === 'plan' ? <Suspense fallback={null}><PlanPanel record={current} domain={domain} levels={stale ? null : levels} receiverName={receiverName} saveHeader={saveHeader} onPreview={setPreview} readOnly={readOnly} t={t} language={language} /></Suspense>
    : section === 'settings' ? <SettingsPanel t={t} language={language} setLanguage={setLanguage} basemap={basemap} setBasemap={setBasemap}
    threeD={{ onOpen: () => openViewer({ projectId: project.id, variantId: variant.id }), project: current }} />
    : section === 'assumptions' ? <AssumptionsPanel {...props} />
      : section === 'result' ? <ResultPanel study={study} stale={stale} period={period} setPeriod={setPeriod} barriers={barriers} compute={compute}
        select={(id) => setSelection({ collection: 'receivers', id })} selection={selection} {...props} />
        : chosen && selection.collection === 'directions' ? <DirectionEditor key={chosen.id} direction={chosen} back={back}
          onChange={edit('directions')} onDelete={ask} onReverse={() => { const r = reverseOf(chosen); change(d => put(d, 'directions', r)); setSelection({ collection: 'directions', id: r.id }) }} {...props} />
          : chosen && selection.collection === 'receivers' ? <ReceiverEditor key={chosen.id} receiver={chosen} back={back}
            onChange={edit('receivers')} onDelete={ask} moving={picking?.kind === 'move'}
            onMove={() => setPicking(picking?.kind === 'move' ? null : { kind: 'move', id: chosen.id })} {...props} />
            : section === 'receivers' ? <ReceiversPanel use={use} setUse={setUse} picking={picking?.kind === 'new'}
              onPick={() => setPicking(picking?.kind === 'new' ? null : { kind: 'new' })} select={select} {...props} />
              : <TrainsPanel form={form} setForm={setForm} onAdd={addDirection} select={select} {...props} />

  return (
    <Shell>
      <Rail label={t('tool')}
        brand={<RailBrand href={projectsUrl()} onClick={home} label={t('infrastructure')} name={t('tool')}><LogoIcon /></RailBrand>}
        top={<>
          <RailButton icon={<TrainsIcon />} label={t('section_trains')} pressed={section === 'trains'} onClick={open('trains')}
            count={counts.errors || counts.warnings} countTone={counts.errors ? undefined : 'warn'} />
          <RailButton icon={<ReceiverIcon />} label={t('section_receivers')} pressed={section === 'receivers'} onClick={open('receivers')} />
          <RailButton icon={<ResultIcon />} label={t('section_result')} pressed={section === 'result'} onClick={() => go('result', () => setPicking(null))} />
          <RailButton icon={<AssumptionsIcon />} label={t('section_assumptions')} pressed={section === 'assumptions'} onClick={open('assumptions')} />
          <RailDivider />
          <RailButton icon={<PlanIcon />} label={t('section_plan')} pressed={section === 'plan'} onClick={() => go('plan')} />
        </>}
        bottom={<>
          {!readOnly && <>
            <RailRow>
              <RailButton bare icon={<UndoIcon />} label={t('undo')} disabled={!history.past.length} onClick={undo} />
              <RailButton bare icon={<RedoIcon />} label={t('redo')} disabled={!history.future.length} onClick={redo} />
            </RailRow>
            <RailDivider />
          </>}
          <RailButton icon={<HomeIcon />} label={t('infrastructure')} onClick={home} />
          <RailButton icon={<SettingsIcon />} label={t('section_settings')} pressed={section === 'settings'} onClick={() => go('settings')} />
        </>}
      />
      <FootContext.Provider value={readOnly || ['settings', 'result', 'assumptions', 'plan'].includes(section) ? null : (
        <CommitFoot language={language} draft={drafted} busy={busy} onDiscard={dropDraft} onCommit={commitAll} />
      )}>{panel}</FootContext.Provider>
      <Workspace>
        <WorkingCopyBar title={project.title} subtitle={variant.name} revision={t('revision_n', { n: copy.base.number })}
          {...(readOnly
            ? { note: t('read_only_note'), actions: [{ label: t('back'), onClick: () => location.assign(projectsUrl()) }] }
            : {
              state: drafted ? 'draft' : changes ? 'local' : 'clean',
              stateLabel: drafted ? t('draft_changes', { n: drafted }) : changes ? t('local_changes', { n: changes }) : t('saved'),
              stateTitle: drafted ? t('draft_hint') : changes ? t('local_changes_hint') : undefined,
              actions: commitActions({
                language, draft: drafted, changes, busy, onUpdate: update,
                onDiscard: () => setDialog({ kind: drafted ? 'dropDraft' : 'discard' }), onCheckIn: () => setDialog({ kind: 'checkin' }),
              }),
            })} />
        <div className="tool-fit"><IconButton label={t('fit')} icon={<FitIcon />} onClick={() => setFitKey(k => k + 1)} /></div>
        {preview && section === 'plan' && (
          <Suspense fallback={null}>
            <PlanPreview plan={preview.plan} filenameBase={preview.filenameBase} onClose={() => setPreview(null)} language={language} t={t} />
          </Suspense>
        )}
        {notice && (
          <div className="tool-notice" role="status">
            <Message tone={notice.tone}>{notice.text}</Message>
            <IconButton label={t('close')} icon={<span aria-hidden="true">×</span>} variant="ghost" size="small" onClick={() => setNotice(null)} />
          </div>
        )}
        {!tracks.length && <div className="tool-notice"><Message tone="info">{t('empty_net')}</Message></div>}
        {picking && (
          <div className="tool-mode" role="status">
            <span>{picking.kind === 'move' ? t('pick_move') : t('pick_receiver', { use: t(`use_${use}`) })}</span>
            <Button size="small" onClick={() => setPicking(null)}>{picking.kind === 'move' ? t('cancel') : t('receiver_done')}</Button>
          </div>
        )}
        <PlanView lines={lines} receivers={domain.collections.receivers} barriers={barriers} barrierOffset={settings?.barrierOffset}
          result={result} period={period} way={way} levels={levels} selection={selection?.collection === 'receivers' ? selection.id : null}
          picking={!!picking} basemap={basemap} fitKey={fitKey}
          onSelect={(id) => select(id ? { collection: 'receivers', id } : null)} onPick={pick} />
      </Workspace>

      {leave.dialog}
      {dialog?.kind === 'checkin' && <CheckInDialog t={t} onCancel={() => setDialog(null)} onSubmit={checkIn} />}
      {dialog?.kind === 'dropDraft' && (
        <ConfirmDialog title={t('discard')} confirmLabel={t('discard')} cancelLabel={t('cancel')} danger
          onCancel={() => setDialog(null)} onConfirm={dropDraft}>
          <p className="ui-muted">{t('draft_discard_ask', { n: drafted })}</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'discard' && (
        <ConfirmDialog title={t('discard')} confirmLabel={t('discard')} cancelLabel={t('cancel')} danger
          onCancel={() => setDialog(null)} onConfirm={discard}>
          <p className="ui-muted">{t('discard_ask', { n: changes })}</p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog title={t('delete')} confirmLabel={t('delete')} cancelLabel={t('cancel')} danger
          onCancel={() => setDialog(null)} onConfirm={() => { confirmed(d => without(d, dialog.collection, dialog.id)); setSelection(null); setDialog(null) }}>
          <p className="ui-muted">{dialog.collection === 'directions'
            ? directionName(domain.collections.directions.find(o => o.id === dialog.id))
            : receiverName(domain.collections.receivers.find(o => o.id === dialog.id))}</p>
        </ConfirmDialog>
      )}
    </Shell>
  )
}

const fmt = (v, language, digits = 1) => (v == null ? '—' : v.toLocaleString(language === 'en' ? 'en' : 'de', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−'))
const swatch = (color) => <span className="tool-swatch" style={{ background: color }} aria-hidden="true" />
const stationOptions = (stations) => stations.map(s => ({ value: s.id, label: s.name })).sort((a, b) => a.label.localeCompare(b.label, 'de'))
const mine = (findings, collection, id) => [...findings.errors.map(f => ({ ...f, tone: 'error' })), ...findings.warnings.map(f => ({ ...f, tone: 'warn' }))]
  .filter(f => f.collection === collection && f.id === id)

/** The directions: every one to choose with its trains by day and night, a new one from a place to a place. */
function TrainsPanel({ domain, stations, directionName, form, setForm, onAdd, select, findings, readOnly, t }) {
  const valid = form.from && form.to && form.from !== form.to
  return (
    <Panel title={t('section_trains')} intro={t('section_trains_intro')}>
      <Section title={t('section_trains')}>
        {domain.collections.directions.length
          ? <div className="ui-options">{domain.collections.directions.map(d => (
            <Option key={d.id} end={t('trains_n', { day: totalOf(d, 'day'), night: totalOf(d, 'night') })} onClick={() => select({ collection: 'directions', id: d.id })}>
              {directionName(d)}{mine(findings, 'directions', d.id).length ? ' ⚠' : ''}
            </Option>
          ))}</div>
          : <p className="ui-list-empty">{t('directions_none')}</p>}
      </Section>
      {!readOnly && (
        <Section title={t('direction_new')}>
          <div className="ui-fields">
            <SelectField wide compact label={t('from')} value={form.from} empty={t('place_choose')} options={stationOptions(stations)}
              onChange={(from) => setForm(f => ({ ...f, from }))} />
            <SelectField wide compact label={t('to')} value={form.to} empty={t('place_choose')} options={stationOptions(stations)}
              onChange={(to) => setForm(f => ({ ...f, to }))} />
          </div>
          <div className="ui-row"><Button size="small" variant="primary" disabled={!valid} onClick={onAdd}>{t('direction_add')}</Button></div>
        </Section>
      )}
    </Panel>
  )
}

/** The reference train a group runs with, as the assumptions name it. */
function referenceOf(group, settings, t) {
  const key = settings?.[group]?.vehicle
  if (!key) return '—'
  if (key === 'auto') return t('reference_auto')
  return BUILT_IN.find(v => v.key === key)?.vehicle?.name ?? key
}

/** A count in the table of trains: its label for assistive technology only, the row and column say it to the eye. */
function CountInput({ label, value, onChange, disabled }) {
  return (
    <input className="ui-input tool-count" type="number" min={0} step={1} aria-label={label} value={value ?? 0} disabled={disabled}
      onChange={(e) => { const n = Number(e.target.value); onChange(Number.isFinite(n) ? n : 0) }} />
  )
}

/** One direction: its places and name, its trains by group, by day and by night. */
function DirectionEditor({ direction, stations, directionName, settings, findings, back, onChange, onDelete, onReverse, readOnly, t }) {
  const place = (key) => (id) => {
    const s = stations.find(x => x.id === id)
    if (s) onChange({ ...direction, [key]: s.kind === 'end' ? { endMarkId: s.end.markId } : { operationalPointId: s.pointId } })
  }
  return (
    <Panel title={t('direction_title')} back={{ label: t('back'), onClick: back }}>
      <div className="tool-editor">
        <p className="ui-row"><strong>{directionName(direction)}</strong></p>
        {mine(findings, 'directions', direction.id).map((f, i) => <Message key={i} tone={f.tone}>{t(`finding_${f.code}`, f.params)}</Message>)}
        <div className="ui-fields">
          <SelectField wide compact label={t('from')} value={placeId(direction.from)} disabled={readOnly} options={stationOptions(stations)} onChange={place('from')} />
          <SelectField wide compact label={t('to')} value={placeId(direction.to)} disabled={readOnly} options={stationOptions(stations)} onChange={place('to')} />
          <TextField wide compact label={t('name')} value={direction.name ?? ''} disabled={readOnly}
            onChange={(name) => { const { name: _n, ...rest } = direction; onChange(name.trim() ? { ...rest, name } : rest) }} />
        </div>
        <Section title={t('direction_trains')}>
          <table className="tool-table">
            <thead><tr><th>{t('group')}</th>{PERIODS.map(p => <th key={p}>{t(`period_${p}`)}</th>)}</tr></thead>
            <tbody>
              {GROUPS.map(g => (
                <tr key={g}>
                  <th scope="row">{t(`group_${g}`)}<span className="ui-muted tool-sub">{t(`group_${g}_stops`)} · {referenceOf(g, settings, t)}</span></th>
                  {PERIODS.map(p => (
                    <td key={p}>
                      <CountInput label={`${t(`group_${g}`)} ${t(`period_${p}`)}`} value={countOf(direction, g, p)} disabled={readOnly}
                        onChange={(n) => onChange(withCount(direction, g, p, n))} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        {!readOnly && (
          <div className="ui-row">
            <Button size="small" onClick={onReverse}>{t('direction_reverse')}</Button>
            <Button size="small" variant="danger" onClick={onDelete}>{t('delete')}</Button>
          </div>
        )}
      </div>
    </Panel>
  )
}

/** A receiver's levels as a line: by day and by night against its limits. */
function levelLine(level, t, language) {
  if (!level) return null
  if (level.error) return t(`receiver_error_${level.error}`)
  return PERIODS.map(p => `${t(`period_${p}`)} ${fmt(level[p], language)}`).join(' · ')
}

/** The receivers: every one to choose, the use of the next ones, setting them on the plan. */
function ReceiversPanel({ domain, receiverName, use, setUse, picking, onPick, select, levels, readOnly, t }) {
  const { language } = useTexts()
  return (
    <Panel title={t('section_receivers')} intro={t('section_receivers_intro')}>
      <Section title={t('section_receivers')}>
        {domain.collections.receivers.length
          ? <div className="ui-options">{domain.collections.receivers.map(r => (
            <Option key={r.id} icon={swatch(USE_COLORS[r.use])} end={levelLine(levels.get(r.id), t, language)} onClick={() => select({ collection: 'receivers', id: r.id })}>
              {receiverName(r)}
            </Option>
          ))}</div>
          : <p className="ui-list-empty">{t('receivers_none')}</p>}
      </Section>
      {!readOnly && (
        <Section title={t('receiver_new')}>
          <div className="ui-fields">
            <SelectField wide compact label={t('use')} value={use} options={USES.map(u => ({ value: u, label: t(`use_${u}`) }))} onChange={(u) => u && setUse(u)} />
          </div>
          <div className="ui-row"><Button size="small" active={picking} variant={picking ? undefined : 'primary'} onClick={onPick}>{picking ? t('receiver_done') : t('receiver_place')}</Button></div>
        </Section>
      )}
    </Panel>
  )
}

/** A receiver's level in a period against its limit, as a row. */
function LevelRow({ label, value, limit, t, language }) {
  const over = value != null && limit != null ? Math.round((value - limit) * 10) / 10 : null
  return (
    <tr className={over != null && over > 0 ? 'tool-over' : undefined}>
      <th scope="row">{label}</th>
      <td>{value == null ? t('nothing_heard') : t('db', { v: fmt(value, language) })}</td>
      <td>{limit == null ? '—' : t('db', { v: fmt(limit, language, 0) })}</td>
      <td>{over == null ? '—' : t(over > 0 ? 'db_over' : 'db_under', { v: fmt(over, language) })}</td>
    </tr>
  )
}

/** One receiver: its use and name, where it is, its levels where computed; setting it again, deleting it. */
function ReceiverEditor({ receiver, receiverName, levels, back, onChange, onDelete, onMove, moving, readOnly, t }) {
  const { language } = useTexts()
  const level = levels.get(receiver.id)
  const [e, n] = receiver.position ?? []
  return (
    <Panel title={t('receiver_title')} back={{ label: t('back'), onClick: back }}>
      <div className="tool-editor">
        <p className="ui-row">{swatch(USE_COLORS[receiver.use])}<strong>{receiverName(receiver)}</strong></p>
        <div className="ui-fields">
          <SelectField wide compact label={t('use')} value={receiver.use} disabled={readOnly}
            options={USES.map(u => ({ value: u, label: t(`use_${u}`) }))} onChange={(u) => u && onChange({ ...receiver, use: u })} />
          <TextField wide compact label={t('name')} value={receiver.name ?? ''} disabled={readOnly}
            onChange={(name) => { const { name: _n, ...rest } = receiver; onChange(name.trim() ? { ...rest, name } : rest) }} />
        </div>
        <p className="ui-muted">{t('position')}: {t('position_line', { e: fmt(e, language, 1), n: fmt(n, language, 1), epsg: receiver.epsg })}</p>
        {level?.error && <Message tone="warn">{t(`receiver_error_${level.error}`)}</Message>}
        {level && !level.error && (
          <Section title={t('level')}>
            <table className="tool-table">
              <thead><tr><th>{t('period')}</th><th>{t('level')}</th><th>{t('limit')}</th><th>{t('over')}</th></tr></thead>
              <tbody>{PERIODS.map(p => <LevelRow key={p} label={t(`period_${p}`)} value={level[p]} limit={level.limit?.[p]} t={t} language={language} />)}</tbody>
            </table>
            <p className="ui-muted">{t('by_group')}</p>
            <table className="tool-table">
              <tbody>{GROUPS.map(g => (
                <tr key={g}><th scope="row">{t(`group_${g}`)}</th>{PERIODS.map(p => <td key={p}>{level.groups?.[g]?.[p] == null ? '—' : t('db', { v: fmt(level.groups[g][p], language) })}</td>)}</tr>
              ))}</tbody>
            </table>
          </Section>
        )}
        {!readOnly && (
          <div className="ui-row">
            <Button size="small" active={moving} onClick={onMove}>{t('receiver_move')}</Button>
            <Button size="small" variant="danger" onClick={onDelete}>{t('delete')}</Button>
          </div>
        )}
      </div>
    </Panel>
  )
}

/** The result: computing it, the levels at the receivers against their limits, the emission at the rail, what was not computed. */
function ResultPanel({ domain, study, stale, period, setPeriod, barriers, compute, select, selection, directionName, receiverName, t }) {
  const { language } = useTexts()
  const result = study?.result
  const receivers = domain.collections.receivers
  const levelOf = (id) => result?.receivers?.find(r => r.id === id)
  const over = receivers.filter(r => { const l = levelOf(r.id); return l && !l.error && l[period] != null && l[period] > l.limit[period] }).length
  const top = result?.emission?.reduce((m, e) => Math.max(m, e[period] ?? -Infinity), -Infinity)
  const loud = result?.emission?.filter(e => e[period] != null).reduce((m, e) => m + (e.to - e.from), 0) ?? 0
  const direction = (id) => directionName(domain.collections.directions.find(d => d.id === id))
  return (
    <Panel title={t('section_result')} intro={t('section_result_intro')}>
      <div className="ui-row">
        <Button variant="primary" disabled={study?.status === 'busy'} onClick={compute}>{study?.status === 'busy' ? t('computing') : t('compute')}</Button>
      </div>
      {study?.status === 'failed' && <Message tone="error">{t('compute_failed', { error: t(`error_${study.error}`) })}</Message>}
      {!result && study?.status !== 'failed' && study?.status !== 'busy' && <p className="ui-list-empty">{t('not_computed')}</p>}
      {stale && <Message tone="warn">{t('stale')}</Message>}
      <p className="ui-muted">{barriers.length ? t('barriers_line', { n: barriers.length }) : t('barriers_none')}</p>
      {result && <>
        {!result.simulated && <Message tone="info">{t('without_simulation')}</Message>}
        {result.failed?.length > 0 && (
          <Section title={t('failed_title')}>
            {result.failed.map((f, i) => <Message key={i} tone="warn">{t(`failed_${f.error}`, { direction: direction(f.directionId), group: f.group ? t(`group_${f.group}`) : '' })}</Message>)}
          </Section>
        )}
        <Tabs label={t('period')} value={period} onChange={setPeriod} options={PERIODS.map(p => ({ value: p, label: t(`period_${p}`) }))} />
        <Section title={t('levels')}>
          {receivers.length ? <>
            <p className="ui-muted">{t('over_n', { n: over, total: receivers.length })}</p>
            <table className="tool-table tool-levels">
              <thead><tr><th>{t('receiver_title')}</th><th>{t('col_level')}</th><th>{t('col_limit')}</th><th>{t('col_over')}</th></tr></thead>
              <tbody>{receivers.map(r => {
                const l = levelOf(r.id)
                const value = l && !l.error ? l[period] : null
                const limit = l && !l.error ? l.limit[period] : null
                const d = value != null && limit != null ? Math.round((value - limit) * 10) / 10 : null
                return (
                  <tr key={r.id} className={`${d != null && d > 0 ? 'tool-over' : ''}${selection?.id === r.id ? ' tool-chosen' : ''}`} onClick={() => select(r.id)}>
                    <th scope="row">{swatch(USE_COLORS[r.use])} {receiverName(r)}</th>
                    <td>{l?.error ? t(`receiver_error_${l.error}`) : value == null ? t('nothing_heard') : fmt(value, language)}</td>
                    <td>{limit == null ? '—' : fmt(limit, language, 0)}</td>
                    <td>{d == null ? '—' : `${d > 0 ? '+' : ''}${fmt(d, language)}`}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </> : <p className="ui-list-empty">{t('receivers_none')}</p>}
        </Section>
        <Section title={t('emission')}>
          {Number.isFinite(top) && <p className="ui-muted">{t('emission_line', { max: fmt(top, language), km: fmt(loud / 1000, language, 2) })}</p>}
          <p className="ui-muted">{t('emission_legend')}</p>
          <div className="tool-legend">{EMISSION_CLASSES.map(([from, color], i) => (
            <span key={i} className="ui-row">{swatch(color)}{i === 0 ? `< ${EMISSION_CLASSES[1][0]}` : i === EMISSION_CLASSES.length - 1 ? `≥ ${from}` : `${from}–${EMISSION_CLASSES[i + 1][0]}`}</span>
          ))}</div>
        </Section>
        {result.runs?.length > 0 && (
          <Section title={t('runs')}>
            {result.runs.map((r, i) => <p key={i} className="ui-muted">{t('run_line', { direction: direction(r.directionId), group: t(`group_${r.group}`), km: fmt(r.length / 1000, language, 2), v: Math.round(r.top) })}</p>)}
          </Section>
        )}
      </>}
    </Panel>
  )
}

/** The assumptions of the model, as the core's module proposes them. */
function AssumptionsPanel({ settings: s, t }) {
  const { language } = useTexts()
  if (!s) return <Panel title={t('section_assumptions')}><Message tone="error">{t('compute_failed', { error: t('error_core_missing') })}</Message></Panel>
  const n = (v, d = 0) => fmt(v, language, d)
  return (
    <Panel title={t('section_assumptions')} intro={t('section_assumptions_intro')}>
      <div className="tool-editor">
        <p className="tool-formula">{t('formula', { base: n(s.baseLevel), k: n(s.speedFactor) })}</p>
        <ul className="tool-list">
          <li>{t('a_brakes', { regional: n(s.regional.discBrakes), longDistance: n(s.longDistance.discBrakes), freight: n(s.freight.discBrakes) })}</li>
          <li>{t('a_length')}</li>
          <li>{t('a_speed', { v: n(s.leastSpeed) })}</li>
          <li>{t('a_curve', { tight: n(s.tightCurve), tightR: n(s.tightRadius), wide: n(s.wideCurve), wideR: n(s.wideRadius) })}</li>
          <li>{t('a_cant', { per: n(s.cantPer100), most: n(s.cantMost) })}</li>
          <li>{t('a_hours', { dwell: n(s.dwell) })}</li>
          <li>{t('a_spread', { step: n(s.step), reach: n(s.reach / 1000, 1), h: n(s.receiverHeight, 1) })}</li>
          <li>{t('a_barrier', { offset: n(s.barrierOffset, 1) })}</li>
        </ul>
        <Section title={t('reference_train')}>
          {GROUPS.map(g => <p key={g} className="ui-muted">{t(`group_${g}`)}: {referenceOf(g, s, t)}</p>)}
        </Section>
        <Section title={t('a_limits')}>
          <table className="tool-table">
            <thead><tr><th>{t('use')}</th>{PERIODS.map(p => <th key={p}>{t(`period_${p}`)}</th>)}</tr></thead>
            <tbody>{USES.map(u => (
              <tr key={u}><th scope="row">{t(`use_${u}`)}</th>{PERIODS.map(p => <td key={p}>{t('db', { v: n(s.limits[u][p]) })}</td>)}</tr>
            ))}</tbody>
          </table>
        </Section>
      </div>
    </Panel>
  )
}

function SettingsPanel({ t, language, setLanguage, basemap, setBasemap, threeD }) {
  return (
    <Panel title={t('section_settings')}>
      <div className="ui-fields">
        <SelectField wide compact label={t('language')} value={language} options={LANGUAGES.map(l => ({ value: l, label: LANGUAGE_NAMES[l] }))}
          onChange={(l) => l && setLanguage(l)} />
        <SelectField wide compact label={t('basemap')} value={basemap === NO_BASEMAP ? NO_BASEMAP : DEFAULT_BASEMAP}
          options={[{ value: DEFAULT_BASEMAP, label: t('basemap_map') }, { value: NO_BASEMAP, label: t('basemap_none') }]}
          onChange={(id) => id && setBasemap(id)} />
      </div>
      <ModelSection language={language} onOpen={threeD.onOpen} project={threeD.project} />
    </Panel>
  )
}

function CheckInDialog({ t, onCancel, onSubmit }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const submit = async () => {
    setBusy(true); setError(null)
    try { await onSubmit(message) } catch (err) { setError(err.code ?? String(err)); setBusy(false) }
  }
  return (
    <FormDialog title={t('check_in_title')} submitLabel={t('check_in')} cancelLabel={t('cancel')} busy={busy} error={error}
      onCancel={onCancel} onSubmit={submit}>
      <TextField label={t('check_in_message')} value={message} onChange={setMessage} autoFocus />
    </FormDialog>
  )
}
