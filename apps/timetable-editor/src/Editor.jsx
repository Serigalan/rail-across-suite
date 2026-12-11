import { useEffect, useMemo, useState } from 'react'
import { CommitButton, ConfirmDialog, Dialog, DiscardButton, FormDialog, Message, NumberField, Rail, RailBrand, RailButton, RailDivider, Shell, TextField, Workspace, WorkingCopyBar, commitActions, leavePage, useLeaveDraft } from '@rail-across/ui'
import { netLines, stationsOf } from '@rail-across/running-times'
import { copyTrain, dispatchOf, formatClock, newTrain, numberAfter, numberStepOf, playSpan, intervalCopies, remadeTakt, runKey, shiftTrain, taktGroups, trainTitle, TRAIN_COLORS } from '@rail-across/timetables'
import { useCatalogue } from '@rail-across/vehicles'
import { useTexts } from './i18n.js'
import { ChartIcon, GraphIcon, HomeIcon, LiveIcon, LogoIcon, SettingsIcon, TrainIcon } from './icons.jsx'
import { RuntimePanel, RuntimeView } from './runtime/Runtime.jsx'
import { useRuntime } from './runtime/useRuntime.js'
import { runtimeTexts } from './runtime/texts.js'
import TrainsPanel from './panels/TrainsPanel.jsx'
import TimetablePanel from './panels/TimetablePanel.jsx'
import LivePanel from './live/LivePanel.jsx'
import LiveMap from './live/LiveMap.jsx'
import SettingsPanel from './panels/SettingsPanel.jsx'
import TrainSheet from './TrainSheet.jsx'
import TimetableView from './TimetableView.jsx'
import { useTimetables } from './useTimetables.js'
import { useRuns } from '@rail-across/timetables/runs'
import { axisTrainOf, byDeparture } from './rows.js'
import { keepInAddress, keptVehicle, projectsUrl } from './suite.js'

/** The vehicle a new train gets: the one chosen last in this browser, else OSRD's regional multiple unit. */
const FIRST_VEHICLE = 'osrd:emu-regional-train'

/** The number a new train gets: two on from the highest of the timetable's that ends in digits, else none. */
function nextNumber(trains) {
  const numbered = trains.map(tr => tr.number).filter(n => /\d+$/.test(n ?? ''))
  if (!numbered.length) return ''
  const highest = numbered.reduce((a, b) => (Number(b.match(/\d+$/)[0]) > Number(a.match(/\d+$/)[0]) ? b : a))
  return numberAfter(highest, 2)
}

/** How often resolving conflicts moves a train on before it gives up. */
const RESOLVE_ROUNDS = 12

/**
 * How much later a train has to leave to run without conflicts, as far as its
 * run tells [s]: where the trains wait for each other, what it is late by
 * waiting; where conflicts are only said, the longest time it holds a block
 * with another. 0 where it runs clear.
 */
function lateBy(run) {
  if (!run?.blocks) return 0
  if (run.delay > 0.5) return run.delay
  return Math.max(0, ...(run.conflicts ?? []).map(c => c.end - c.begin))
}

/** The sections of the rail an address may open (`section`). */
const SECTIONS = ['timetable', 'trains', 'live', 'runtime']

/**
 * The Fahrplan-Editor: a project's timetables laid on the net of a variant,
 * which it only reads. Its sections, in the rail: *Fahrplan* — the
 * timetables in the panel, a new one, the variant it is laid on and its
 * settings (blocks, the axis and window); in the middle the timetable chosen
 * as a table, as a graphical timetable and on a plain map of the
 * infrastructure —; *Züge* — the timetable chosen, a new train, its trains
 * grouped by where they begin and end; on the page a train, its number,
 * kind, vehicle, departure and margin, where it begins (a station), the
 * stations and halts it stops at or passes, where it ends, with its times as
 * the simulation module runs it and its way on the map —; *Fahrtübersicht*
 * — the timetable played on the map, every train in its colour (live/) —;
 * and *Fahrzeit rechnen* — the running time of one train on its own, with
 * its result under it in the same panel (runtime/). The address opens a
 * section with `section`. A change is kept only once committed — in this
 * browser, where the Baubetriebs-Sim and the Kapazitäts-Sim read it too —
 * and goes to the server for the project when checked in (decision 0017);
 * leaving with changes not committed asks first, choosing another variant
 * too (`onVariant(id, { timetable })`, the Loader's).
 */
export default function Editor({ project, variant, revision, record, local, initial = {}, onVariant }) {
  const { t, language, setLanguage } = useTexts()
  const [section, setSection] = useState(SECTIONS.includes(initial.section) ? initial.section : 'timetable')
  const timetables = useTimetables(project.id, initial.timetable ?? null)
  // a vehicle changed in the Fahrzeug-Editor's tab is there when this one is shown again
  const catalogue = useCatalogue({ refreshOnShow: true })
  const stations = useMemo(() => stationsOf(record), [record])
  const net = useMemo(() => netLines(record), [record])
  const dispatch = useMemo(() => dispatchOf(timetables.draft?.data), [timetables.draft?.data])
  const runs = useRuns(record, stations, timetables.trains, catalogue, dispatch)
  const titles = useMemo(() => new Map(timetables.trains.map(tr => [tr.id, trainTitle(tr) || t('train_unnamed')])), [timetables.trains, t])
  const [trainId, setTrainId] = useState(initial.train ?? null)
  const [dialog, setDialog] = useState(null)   // { kind: 'new' | 'rename' | 'delete' | 'deleteTrain' | 'takt', ... }
  const [axisId, setAxisId] = useState(null)
  const [view, setView] = useState({ from: null, to: null, scale: 4, blocks: true })
  // Computing a running time on its own: its state kept while the timetables are shown, its texts its own.
  const rt = useMemo(() => runtimeTexts(language), [language])
  // A result shown under the train computed, in the same panel: brought into view.
  const runtime = useRuntime({ record, catalogue, t: rt.t, language, onResult: () => requestAnimationFrame(() => document.getElementById('runtime-result')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })) })
  const computing = section === 'runtime'
  // The timetable played: the moment shown, whether it runs on and how fast, which track sections are shown.
  const [play, setPlay] = useState({ time: null, playing: false, speed: 60, sections: 'occupied' })
  const [focus, setFocus] = useState(null)
  const span = useMemo(() => playSpan(runs), [runs])
  const playing = section === 'live' && play.playing && span
  useEffect(() => {
    if (!playing) return undefined
    // ten steps a second are enough for the map, and spare the panel
    let frame, last = performance.now()
    const tick = (now) => {
      frame = requestAnimationFrame(tick)
      if (now - last < 100) return
      const dt = Math.min(1, (now - last) / 1000)
      last = now
      setPlay(p => {
        const time = Math.min(span.to, (p.time ?? span.from) + dt * p.speed)
        return { ...p, time, playing: time < span.to }
      })
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, span])

  const sorted = useMemo(() => byDeparture(timetables.trains), [timetables.trains])
  const colors = useMemo(() => new Map(sorted.map((tr, i) => [tr.id, TRAIN_COLORS[i % TRAIN_COLORS.length]])), [sorted])
  // A Takt is chosen as a whole by its first train (`takt:<id>`): its page edits all its trains at once.
  const groups = useMemo(() => taktGroups(timetables.trains), [timetables.trains])
  const taktLead = trainId?.startsWith('takt:') ? trainId.slice(5) : null
  const taktGroup = taktLead ? groups.find(g => g.followers.length && g.train.id === taktLead) ?? null : null
  const train = taktGroup?.train ?? timetables.trains.find(tr => tr.id === (taktLead ?? trainId)) ?? sorted[0] ?? null
  const chosenId = taktGroup ? `takt:${taktGroup.train.id}` : train?.id ?? null
  const axisTrain = axisTrainOf(sorted, runs, axisId, train)
  useEffect(() => { keepInAddress({ timetable: timetables.selected, train: chosenId, section }) }, [timetables.selected, chosenId, section])
  const { mayEdit, drafted, changes } = timetables
  const [notice, setNotice] = useState(null)   // { tone, text } — what a check-in did

  const update = (id, fn) => timetables.changeTrains(list => list.map(tr => (tr.id === id ? fn(tr) : tr)))
  const addTrain = () => {
    const tr = newTrain({ vehicle: keptVehicle() ?? FIRST_VEHICLE, number: nextNumber(timetables.trains) })
    // A new train goes into the draft: it is filled in and committed before it is copied, repeated or deleted.
    timetables.changeTrains(list => [...list, tr])
    setTrainId(tr.id)
    setSection('trains')
  }
  const copy = (tr) => {
    const c = copyTrain(tr, { number: numberAfter(tr.number, 2) })
    timetables.keepTrains(list => [...list, c])
    setTrainId(c.id)
  }
  // A Takt is committed with its dialog's Committen (decision 0017), as copying and deleting are with theirs.
  const interval = (tr, every, count, numberStep) => timetables.keepTrains(list => [...list, ...intervalCopies(tr, { every, count, numberStep })])
  const removeTrain = (tr) => {
    timetables.keepTrains(list => list.filter(x => x.id !== tr.id))
    setTrainId(null)
  }
  // The Takt chosen: its trains, first the first, how far apart they leave and how their numbers count on.
  const takt = useMemo(() => {
    if (!taktGroup) return null
    const members = [taktGroup.train, ...taktGroup.followers]
    return { members, every: taktGroup.every, step: numberStepOf(members[0].number, members[1]?.number) }
  }, [taktGroup])
  /** The Takt with its trains in place of those it had: `fn(members)` gives them. */
  const replaceTakt = (list, members, next) => {
    const at = list.findIndex(x => x.id === members[0].id)
    const gone = new Set(members.map(m => m.id))
    const rest = list.filter(x => !gone.has(x.id))
    rest.splice(Math.max(0, Math.min(at, rest.length)), 0, ...next)
    return rest
  }
  /** A change of the Takt's first train made in all its trains: the others follow it at the Takt. */
  const updateTakt = (fn) => timetables.changeTrains(list => {
    const members = takt.members.map(m => list.find(x => x.id === m.id) ?? m)
    return replaceTakt(list, members, remadeTakt(fn(members[0]), members, { every: takt.every, count: members.length - 1, numberStep: takt.step }))
  })
  /** The Takt set anew — its interval, how many trains, how their numbers count on —, committed with its dialog. */
  const retakt = (every, count, numberStep) => timetables.keepTrains(list => replaceTakt(list, takt.members, remadeTakt(takt.members[0], takt.members, { every, count, numberStep })))
  /** The whole Takt copied, its numbers counted on after its last train's. */
  const copyTakt = () => {
    const n = takt.members.length
    const copies = takt.members.map(m => copyTrain(m, { number: numberAfter(m.number, takt.step * n) }))
    timetables.keepTrains(list => [...list, ...copies])
    setTrainId(`takt:${copies[0].id}`)
  }
  const removeTakt = (trains) => {
    const gone = new Set(trains.map(tr => tr.id))
    timetables.keepTrains(list => list.filter(x => !gone.has(x.id)))
    setTrainId(null)
  }

  // Resolving conflicts: the trains moved on — a Takt all together — by what they are late by, until they run clear.
  const [resolving, setResolving] = useState(null)   // { ids, round }
  const settled = (tr) => {
    const run = runs.get(tr.id)
    const entry = catalogue.entries.find(e => e.key === tr.vehicle) ?? null
    // its blocks laid among the others' (a run for itself first has none), or a train that cannot run
    const done = run && (run.blocks ? run.conflicts !== undefined : !run.rows)
    return Boolean(done && String(run.key ?? '').startsWith(runKey(tr, entry)))
  }
  const moveOn = (ids, round) => {
    const members = timetables.trains.filter(tr => ids.includes(tr.id))
    const late = Math.max(0, ...members.map(tr => lateBy(runs.get(tr.id))))
    if (!late) {
      setResolving(null)
      setNotice(round ? { tone: 'ok', text: t('resolve_done', { time: formatClock(members[0]?.departure) }) } : { tone: 'ok', text: t('resolve_none') })
      return
    }
    if (round >= RESOLVE_ROUNDS) {
      setResolving(null)
      setNotice({ tone: 'warn', text: t('resolve_failed') })
      return
    }
    // On to the whole minute, as a timetable says a departure.
    const lead = members[0]
    const shift = Math.ceil((lead.departure + late) / 60) * 60 - lead.departure
    timetables.changeTrains(list => list.map(tr => (ids.includes(tr.id) ? shiftTrain(tr, shift) : tr)))
    setResolving({ ids, round: round + 1 })
  }
  const resolve = (members) => { setNotice(null); moveOn(members.map(m => m.id), 0) }
  useEffect(() => {
    if (!resolving) return
    const members = timetables.trains.filter(tr => resolving.ids.includes(tr.id))
    if (!members.length) { setResolving(null); return }
    if (members.every(settled)) moveOn(resolving.ids, resolving.round)
    // run again once the runs of the trains moved are there
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs, resolving])
  /** Another tab: a change lives only while its tab is open (decision 0017) — leaving with one not committed asks in the suite's dialog. */
  const leaveTab = useLeaveDraft(language)
  const show = (next) => {
    if (next !== section && timetables.drafted) {
      leaveTab.ask({ onCommit: () => timetables.commit(), onDiscard: () => timetables.dropDraft(), go: () => setSection(next) })
      return
    }
    setSection(next)
  }
  const leave = () => timetables.guard(() => leavePage(projectsUrl()))
  /** The timetables laid on another variant of the project: what is not committed asked for first, as leaving does. */
  const chooseVariant = (id) => {
    const go = () => onVariant?.(id, { timetable: timetables.selected, section })
    if (timetables.drafted) leaveTab.ask({ onCommit: () => timetables.commit(), onDiscard: () => timetables.dropDraft(), go })
    else go()
  }
  /** A train chosen in the table or the graphical timetable: opened in Züge. */
  const openTrain = (id) => { setTrainId(id); show('trains') }

  const checkIn = async () => {
    setNotice(null)
    const ok = await timetables.checkIn()
    if (ok) setNotice({ tone: 'ok', text: t('check_in_done') })
  }
  const bar = (
    <WorkingCopyBar title={project.title} subtitle={timetables.draft ? `${variant.name} · ${timetables.draft.name}` : variant.name}
      revision={revision?.number != null ? t('revision_n', { n: revision.number }) : undefined}
      state={timetables.draft && mayEdit ? (drafted ? 'draft' : changes ? 'local' : 'clean') : undefined}
      stateLabel={drafted ? t('draft_changes', { n: drafted }) : changes ? t('local_changes', { n: changes }) : t('saved')}
      stateTitle={drafted ? t('draft_hint') : changes ? t('local_changes_hint') : undefined}
      note={timetables.draft && !mayEdit ? t('read_only') : t(local ? 'reads_copy' : 'reads_head')}
      actions={timetables.draft && mayEdit
        ? commitActions({
          language, draft: drafted, changes, busy: timetables.busy,
          onUpdate: () => timetables.update(), onCheckIn: checkIn,
          onDiscard: () => setDialog({ kind: drafted ? 'dropDraft' : 'discardCommitted' }),
        })
        : [{ label: t('back'), onClick: leave }]} />
  )

  const panelProps = { t, language, timetables, sorted, train, chosenId, setTrainId, runs, stations, mayEdit, addTrain, setDialog, dispatch }
  return (
    <Shell>
      <Rail label={t('tool')}
        brand={<RailBrand href={projectsUrl()} onClick={leave} label={t('suite_timetables')} name={t('suite_timetables')}><LogoIcon /></RailBrand>}
        top={<>
          <RailButton icon={<GraphIcon />} label={t('section_timetable')} pressed={section === 'timetable'} onClick={() => show('timetable')} />
          <RailButton icon={<TrainIcon />} label={t('section_trains')} pressed={section === 'trains'} onClick={() => show('trains')} />
          <RailButton icon={<LiveIcon />} label={t('section_live')} pressed={section === 'live'} onClick={() => show('live')} />
          <RailDivider />
          <RailButton icon={<ChartIcon />} label={rt.t('section_train')} pressed={section === 'runtime'} onClick={() => show('runtime')} />
        </>}
        bottom={<>
          <RailDivider />
          <RailButton icon={<HomeIcon />} label={t('suite_timetables')} onClick={leave} />
          <RailButton icon={<SettingsIcon />} label={t('section_settings')} pressed={section === 'settings'} onClick={() => show('settings')} />
        </>}
      />
      {section === 'timetable' && <TimetablePanel {...panelProps} variants={project.variants} variant={variant} onVariant={onVariant ? chooseVariant : null}
        axis={axisTrain} setAxisId={setAxisId} view={view} setView={setView} />}
      {section === 'trains' && <TrainsPanel {...panelProps} />}
      {section === 'live' && <LivePanel t={t} record={record} sorted={sorted} runs={runs} colors={colors} play={play} setPlay={setPlay} span={span}
        onFocus={(id) => setFocus(f => ({ id, n: (f?.n ?? 0) + 1 }))} />}
      {section === 'settings' && <SettingsPanel t={t} language={language} setLanguage={setLanguage} />}
      {computing && <RuntimePanel panelProps={runtime.panelProps} />}
      <Workspace>
        {/* The working copy's bar: the page's header in every section, not over the map or the page. */}
        <header className="tt-header">{bar}</header>
        {notice && !computing && <div className="tt-notice" role="status" onClick={() => setNotice(null)}><Message tone={notice.tone}>{notice.text}</Message></div>}
        {computing && <RuntimeView viewProps={runtime.viewProps} />}
        {section === 'live' && (
          <div className="sim-stack">
            <div className="sim-map-wrap">
              <LiveMap record={record} net={net} trains={sorted} runs={runs} colors={colors} time={play.time ?? span?.from ?? 0}
                sections={play.sections} focus={focus} t={t} />
            </div>
          </div>
        )}
        {computing || section === 'live' ? null : section === 'timetable' || section === 'settings'
          ? <TimetableView t={t} timetables={timetables} trains={sorted} runs={runs} axisTrain={axisTrain} view={view}
              selected={train?.id} onSelect={openTrain} record={record} net={net} stations={stations} />
          : <TrainSheet key={chosenId ?? 'none'} t={t} language={language} train={train} run={train ? runs.get(train.id) : null}
              timetables={timetables} stations={stations} catalogue={catalogue} record={record} net={net} mayEdit={mayEdit} titles={titles} chartT={rt.t}
              takt={takt} runs={runs} resolving={Boolean(resolving)} locked={drafted > 0}
              canResolve={(takt ? takt.members : train ? [train] : []).some(tr => lateBy(runs.get(tr.id)) > 0)}
              update={(fn) => train && (takt ? updateTakt(fn) : update(train.id, fn))}
              onResolve={() => resolve(takt ? takt.members : [train])}
              onCopy={() => (takt ? copyTakt() : copy(train))}
              onInterval={() => setDialog({ kind: 'interval', takt })}
              onDelete={() => setDialog(takt ? { kind: 'deleteTakt', trains: takt.members } : { kind: 'deleteTrain' })}
              onNewTimetable={() => setDialog({ kind: 'new' })} onAddTrain={addTrain} />}
      </Workspace>
      {leaveTab.dialog}
      <Dialogs t={t} language={language} dialog={dialog} setDialog={setDialog} timetables={timetables} train={train} interval={interval} retakt={retakt} removeTrain={removeTrain} removeTakt={removeTakt} />
    </Shell>
  )
}

/** The questions the editor asks: a new timetable's name, another name, deleting, a Takt. */
function Dialogs({ t, language, dialog, setDialog, timetables, train, interval, retakt, removeTrain, removeTakt }) {
  const [name, setName] = useState('')
  const [form, setForm] = useState({ every: 60, count: 4, step: 2 })
  const close = () => setDialog(null)
  const kind = dialog?.kind
  useEffect(() => {
    if (kind === 'new') setName(t('timetable_default'))
    if (kind === 'rename') setName(timetables.draft?.name ?? '')
    // a Takt's dialog opens on the Takt as it is
    if (kind === 'interval' && dialog.takt) setForm({ every: Math.round(dialog.takt.every / 60), count: dialog.takt.members.length - 1, step: dialog.takt.step })
    // the name is set when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])
  if (timetables.ask) {
    return (
      <ConfirmDialog title={t('discard_title')} confirmLabel={t('discard')} cancelLabel={t('keep_editing')} danger
        onConfirm={timetables.confirm} onCancel={timetables.dismiss}>
        <p className="ui-muted">{t('discard_text')}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'new') {
    return (
      <FormDialog title={t('timetable_new')} submitLabel={t('create')} cancelLabel={t('cancel')} busy={timetables.busy} canSubmit={Boolean(name.trim())}
        error={timetables.error ? t('error_save', { error: timetables.error }) : null} onCancel={close}
        onSubmit={() => timetables.guard(async () => { if (await timetables.create(name.trim())) close() })}>
        <div className="ui-fields"><TextField wide label={t('timetable_name')} value={name} onChange={setName} autoFocus /></div>
      </FormDialog>
    )
  }
  if (kind === 'rename') {
    return (
      <FormDialog title={t('timetable_rename')} submitLabel={t('apply')} cancelLabel={t('cancel')} canSubmit={Boolean(name.trim())}
        onCancel={close} onSubmit={() => { timetables.rename(name.trim()); close() }}>
        <div className="ui-fields"><TextField wide label={t('timetable_name')} value={name} onChange={setName} autoFocus /></div>
        <p className="ui-muted">{t('timetable_rename_note')}</p>
      </FormDialog>
    )
  }
  if (kind === 'dropDraft') {
    return (
      <ConfirmDialog title={t('discard_title')} confirmLabel={t('discard')} cancelLabel={t('keep_editing')} danger
        onConfirm={() => { timetables.dropDraft(); close() }} onCancel={close}>
        <p className="ui-muted">{t('draft_discard_ask', { n: timetables.drafted })}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'discardCommitted') {
    return (
      <ConfirmDialog title={t('discard_title')} confirmLabel={t('discard')} cancelLabel={t('cancel')} danger busy={timetables.busy}
        onConfirm={async () => { await timetables.discardCommitted(); close() }} onCancel={close}>
        <p className="ui-muted">{t('committed_discard_ask', { n: timetables.changes })}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'delete') {
    return (
      <ConfirmDialog title={t('timetable_delete_title', { name: timetables.current?.name })} confirmLabel={t('delete')} cancelLabel={t('cancel')} danger busy={timetables.busy}
        onConfirm={async () => { if (await timetables.remove()) close() }} onCancel={close}>
        <p className="ui-muted">{t('timetable_delete_text', { n: timetables.current?.data.trains.length ?? 0 })}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'deleteTrain' && train) {
    return (
      <ConfirmDialog title={t('train_delete_title')} confirmLabel={t('delete')} cancelLabel={t('cancel')} danger
        onConfirm={() => { removeTrain(train); close() }} onCancel={close}>
        <p className="ui-muted">{t('train_delete_text')}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'deleteTakt' && dialog.trains?.length) {
    return (
      <ConfirmDialog title={t('takt_delete_title')} confirmLabel={t('delete')} cancelLabel={t('cancel')} danger busy={timetables.busy}
        onConfirm={() => { removeTakt(dialog.trains); close() }} onCancel={close}>
        <p className="ui-muted">{t('takt_delete_text', { n: dialog.trains.length, first: trainTitle(dialog.trains[0]) || t('train_unnamed') })}</p>
      </ConfirmDialog>
    )
  }
  if (kind === 'interval' && train) {
    const takt = dialog.takt
    const ok = form.every > 0 && Number.isInteger(form.count) && form.count >= 1 && form.count <= 100
    const submit = async () => {
      if (!ok) return
      if (takt) await retakt(Math.round(form.every * 60), form.count, form.step ?? 0)
      else await interval(train, Math.round(form.every * 60), form.count, form.step ?? 0)
      close()
    }
    // Its buttons the suite's own (packages/ui): Verwerfen and Übernehmen, as at the foot of a train.
    return (
      <Dialog title={t(takt ? 'takt_edit_title' : 'interval_title')} onClose={close} busy={timetables.busy} onSubmit={submit}
        actions={<>
          <DiscardButton language={language} onClick={close} disabled={timetables.busy} />
          <CommitButton language={language} onClick={submit} disabled={timetables.busy || !ok} />
        </>}>
        <p className="ui-muted">{t(takt ? 'takt_edit_text' : 'interval_text')}</p>
        <div className="ui-fields">
          <NumberField compact label={t('interval_every')} value={form.every} min={1} step={1} onChange={(v) => setForm(f => ({ ...f, every: v }))} />
          <NumberField compact label={t('interval_count')} value={form.count} min={1} max={100} step={1} onChange={(v) => setForm(f => ({ ...f, count: v }))} />
          <NumberField compact label={t('interval_step')} value={form.step} step={1} onChange={(v) => setForm(f => ({ ...f, step: v }))} />
        </div>
        <p className="ui-muted">{t(takt ? 'takt_edit_make' : 'interval_make', { n: ok ? (takt ? form.count + 1 : form.count) : 0 })}</p>
      </Dialog>
    )
  }
  return null
}
