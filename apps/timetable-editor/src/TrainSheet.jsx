import { Fragment, useMemo, useState } from 'react'
import { Badge, Button, Checkbox, CommitButton, DiscardButton, IconButton, Message, NumberField, PlusIcon, SelectField, TextField, TrashIcon } from '@rail-across/ui'
import { atPlace, CATEGORIES, categoryColor, formatClock, itineraryOptions, newPoint, parseClock, stopsAt, taktNumber, trainProblems, trainTitle, TURNAROUND } from '@rail-across/timetables'
import { formatDistance, heightProfile, lngLatAt, marginValue, placeIdOf, placeOf, stationById } from '@rail-across/running-times'
import { comfortsOf, curveFor, modeLabel, powerOf } from '@rail-across/vehicles'
import { CopyIcon, DeleteIcon, DownIcon, IntervalIcon, ResolveIcon, UpIcon } from './icons.jsx'
import { InfoTitle } from './Info.jsx'
import MapView from './map/MapView.jsx'
import RunChart from './runtime/RunChart.jsx'
import { insertionIndex } from './rows.js'
import { keepVehicle, vehicleUrl } from './suite.js'

/**
 * A train on its page: what it is — number, kind, name, vehicle, departure,
 * margin —, its way — the station it begins at, the stations and halts on the
 * way where it stops or passes, the station it ends at —, its times as it
 * runs, a row for every station it passes, its way on the map, and its speed
 * and the height along its way, as computing a running time shows them. A train
 * begins and ends at a station (Bahnhof) only: the choice for its first and
 * last point offers no other.
 */
export default function TrainSheet(props) {
  const { t, train, timetables, mayEdit, onNewTimetable, onAddTrain } = props
  if (!timetables.draft) {
    return (
      <div className="tt-scroll"><div className="tt-page tt-empty">
        {timetables.loading ? <p className="ui-muted">{t('loading')}</p> : <>
          <p className="ui-muted">{timetables.list.length ? t('timetable_choose') : t('timetables_none_lead')}</p>
          {timetables.mayAdd && !timetables.list.length && <Button variant="primary" icon={<PlusIcon size={14} />} onClick={onNewTimetable}>{t('timetable_new')}</Button>}
        </>}
      </div></div>
    )
  }
  if (!train) {
    return (
      <div className="tt-scroll"><div className="tt-page tt-empty">
        <p className="ui-muted">{t('trains_none_lead')}</p>
        {mayEdit && <Button variant="primary" icon={<PlusIcon size={14} />} onClick={onAddTrain}>{t('train_new')}</Button>}
      </div></div>
    )
  }
  return <Sheet {...props} />
}

/** A train's action, the commit's button: filled, the symbol before the word; `danger` in the colour of deleting. */
function ActionButton({ icon, danger = false, children, ...rest }) {
  return (
    <button type="button" className={`ui-wc-btn ${danger ? 'ui-wc-btn-delete' : 'ui-wc-btn-commit'}`} {...rest}>
      {icon}{children}
    </button>
  )
}

function Sheet({ t, language, train, run, runs, timetables, stations, catalogue, record, net, mayEdit, titles, chartT, update, onCopy, onInterval, onDelete, onResolve, canResolve = false, resolving = false, locked = false, takt = null }) {
  const entry = catalogue.entries.find(e => e.key === train.vehicle) ?? null
  const problems = trainProblems(train, stations, { vehicle: catalogue.loading || Boolean(entry), record })
  const set = (patch) => update(tr => ({ ...tr, ...patch }))
  const ro = !mayEdit
  return (
    <div className="tt-scroll">
      <div className="tt-page">
        {timetables.conflict && (
          <Message tone="warn">{t('conflict', { name: timetables.conflict.updatedBy?.name ?? '?', time: new Date(timetables.conflict.updatedAt).toLocaleString(language) })}</Message>
        )}
        <header className="tt-head">
          <div className="tt-title">
            <h1><span className="tt-dot tt-dot-big" style={{ background: categoryColor(train.category) }} />
              {takt ? trainTitle({ ...train, number: taktNumber(takt.members.map(m => m.number)) }) || t('train_unnamed') : trainTitle(train) || t('train_unnamed')}</h1>
            <div className="tt-badges">
              {takt && <Badge>{t('takt_badge', { min: Math.round(takt.every / 60), n: takt.members.length })}</Badge>}
              {run?.rows && <Badge tone="ok">{t('runs_ok')}</Badge>}
              {problems.length > 0 && <Badge tone="warn">{t('problems_n', { n: problems.length })}</Badge>}
              {!problems.length && run && !run.rows && <Badge tone="warn">{t('train_cannot_run')}</Badge>}
            </div>
          </div>
          {mayEdit && (
            <div className="ui-row tt-actions">
              {/* Resolving conflicts moves the departure in the draft, as editing it does. Copying, a Takt and deleting are
                  committed with their button: only once the train is committed, alike. All of them look like the commit —
                  filled, the symbol before the word; what throws away or deletes in the colour of danger. On a Takt's page
                  they act on the whole Takt. */}
              <ActionButton icon={<ResolveIcon />} disabled={!canResolve || resolving} title={t(takt ? 'resolve_takt_hint' : 'resolve_hint')} onClick={onResolve}>
                {t(resolving ? 'resolving' : 'resolve')}
              </ActionButton>
              <ActionButton icon={<CopyIcon />} disabled={locked} title={locked ? t('commit_first') : takt ? t('takt_copy_hint', { n: takt.members.length }) : undefined} onClick={onCopy}>{t('train_copy')}</ActionButton>
              <ActionButton icon={<IntervalIcon />} disabled={locked} title={locked ? t('commit_first') : takt ? t('takt_edit_title') : undefined} onClick={onInterval}>{t('interval')}</ActionButton>
              <ActionButton danger icon={<DeleteIcon />} disabled={locked} title={locked ? t('commit_first') : takt ? t('takt_delete_hint', { n: takt.members.length }) : undefined} onClick={onDelete}>
                {t(takt ? 'takt_delete' : 'delete')}
              </ActionButton>
              {/* What is open in the timetable, kept or thrown away beside the train's actions (decision 0017). */}
              <span className="tt-actions-gap" aria-hidden="true" />
              <DiscardButton language={language} className="ui-wc-btn-delete" disabled={timetables.busy || !timetables.drafted} onClick={timetables.dropDraft} />
              <CommitButton language={language} disabled={timetables.busy || !timetables.drafted} onClick={() => timetables.commit()} />
            </div>
          )}
        </header>

        <div className="tt-grid">
          <div className="tt-col">
            <section className="tt-card">
              <h2>{t('card_train')}</h2>
              <div className="ui-fields tt-fields-3">
                <TextField compact label={t('f_category')} value={train.category} list="tt-categories" maxLength={20} disabled={ro} onChange={(v) => set({ category: v })} />
                <TextField compact label={t('f_number')} value={train.number} maxLength={40} disabled={ro} onChange={(v) => set({ number: v })} />
                <ClockField t={t} label={t('f_departure')} value={train.departure} disabled={ro} onChange={(v) => v != null && set({ departure: v })} />
              </div>
              <datalist id="tt-categories">{CATEGORIES.map(c => <option key={c} value={c} />)}</datalist>
              <div className="ui-fields">
                <TextField wide label={t('f_name')} value={train.name} maxLength={200} disabled={ro} placeholder={t('f_name_hint')} onChange={(v) => set({ name: v })} />
              </div>
              <VehicleFields t={t} train={train} entry={entry} catalogue={catalogue} ro={ro} set={set} />
              <div className="ui-fields tt-fields-2">
                <TextField compact label={t('f_margin')} value={train.margin} disabled={ro} placeholder="5 %" hint={marginValue(train.margin) == null ? t('margin_invalid') : undefined} onChange={(v) => set({ margin: v })} />
                <SelectField compact label={t('f_distribution')} value={train.distribution ?? 'mareco'} disabled={ro} onChange={(v) => v && set({ distribution: v })}
                  options={[{ value: 'mareco', label: t('distribution_mareco') }, { value: 'linear', label: t('distribution_linear') }]} />
              </div>
            </section>

            {takt && <TaktCard t={t} takt={takt} runs={runs} />}
            <RouteCard t={t} train={train} stations={stations} record={record} run={run} problems={problems} ro={ro} update={update} />
          </div>

          <div className="tt-col">
            <TimesCard t={t} language={language} train={train} run={run} stations={stations} problems={problems} ro={ro} update={update} />
            {run?.blocks && !problems.length && <OccupancyCard t={t} train={train} run={run} record={record} stations={stations} titles={titles} />}
            <section className="tt-card tt-map-card">
              <h2>{t('card_map')}</h2>
              <div className="tt-map-box">
                <MapView t={t} record={record} net={net} stations={stations} path={run?.route?.path ?? null}
                  points={run?.route ? run.route.chosen.map((loc, i) => ({ kind: i === 0 ? 'start' : i === run.route.chosen.length - 1 ? 'end' : train.points[i]?.stop ? 'stop' : 'pass', lngLat: lngLatAt(record, loc) })) : []} />
              </div>
            </section>
          </div>
        </div>
        {run?.result && chartT && <RunCard t={t} chartT={chartT} language={language} run={run} record={record} />}
      </div>
    </div>
  )
}

/**
 * The trains of a Takt: each with its number, when it leaves and arrives and
 * whether it runs clear. What is set on the page is set for all of them; the
 * first train's times stand for the others.
 */
function TaktCard({ t, takt, runs }) {
  return (
    <section className="tt-card">
      <h2>{t('takt_trains', { n: takt.members.length })}</h2>
      <p className="ui-muted">{t('takt_trains_note')}</p>
      <ul className="tt-takt-trains">
        {takt.members.map(m => {
          const run = runs?.get(m.id)
          const rows = run?.rows
          return (
            <li key={m.id}>
              <span>{trainTitle({ ...m, name: '' }) || t('train_unnamed')}</span>
              <span className="ui-muted">{rows?.length ? `${formatClock(rows[0].departure)} → ${formatClock(rows[rows.length - 1].arrival)}` : formatClock(m.departure)}</span>
              {run?.conflicts?.length ? <Badge tone="danger" title={t('conflicts_n', { n: run.conflicts.length })}>!</Badge>
                : run?.delay > 0.5 ? <Badge title={t('waits_blocks', { time: Math.round(run.delay) })}>+{Math.round(run.delay / 60)}′</Badge> : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The train's speed over its way — allowed, fastest, with its margin — and under it the height, the stations it passes marked. */
function RunCard({ t, chartT, language, run, record }) {
  const profile = useMemo(() => heightProfile(record, run.route.path), [record, run.route.path])
  const rows = (run.rows ?? []).filter(r => r.offset != null)
  return (
    <section className="tt-card tt-run-card">
      <h2>{t('card_run')}</h2>
      <RunChart run={run} profile={profile} length={run.request.path.length} offsets={rows.map(r => r.offset)} labels={rows.map(r => r.name)} at={null} t={chartT} language={language} />
    </section>
  )
}

/** A clock time to type — 7:05, 07:05:30 —, taken once it reads; `empty` allows none. */
function ClockField({ t, label, value, onChange, disabled, empty = false, compact = true }) {
  const show = (v) => (v == null ? '' : formatClock(v, { seconds: v % 60 !== 0 }))
  const [text, setText] = useState(() => show(value))
  const [seen, setSeen] = useState(value)
  if (value !== seen) { setSeen(value); setText(show(value)) }
  const blank = !text.trim()
  const bad = blank ? !empty : parseClock(text) == null
  return (
    <TextField compact={compact} label={label} value={text} disabled={disabled} placeholder={empty ? '–' : 'hh:mm'} inputMode="numeric"
      hint={bad ? t('clock_invalid') : undefined}
      onChange={(v) => {
        setText(v)
        const parsed = v.trim() ? parseClock(v) : null
        if (parsed != null || (empty && !v.trim())) { setSeen(parsed); onChange(parsed) }
      }} />
  )
}

/** The vehicle of the catalogue, its traction mode and comfort; shown in the Fahrzeug-Editor in a tab of its own. */
function VehicleFields({ t, train, entry, catalogue, ro, set }) {
  const vehicle = entry?.vehicle ?? null
  const modes = Object.keys(vehicle?.effort_curves?.modes ?? {})
  const mode = modes.includes(train.mode) ? train.mode : vehicle?.effort_curves?.default_mode
  const comforts = vehicle ? comfortsOf(vehicle, mode) : []
  const comfort = comforts.includes(train.comfort) ? train.comfort : 'STANDARD'
  if (catalogue.loading) return <p className="ui-muted">{t('loading')}</p>
  return (
    <>
      <div className="ui-fields tt-vehicle">
        <SelectField wide label={t('f_vehicle')} value={entry?.key ?? null} empty={t('choose')} disabled={ro}
          onChange={(k) => { if (k) { keepVehicle(k); set({ vehicle: k, mode: null }) } }}
          options={catalogue.entries.map(e => ({ value: e.key, label: e.source === 'osrd' ? `${e.vehicle.name} (OSRD)` : e.vehicle.name }))} />
        {modes.length > 1 && <SelectField compact label={t('f_mode')} value={mode} disabled={ro} onChange={(m) => m && set({ mode: m })}
          options={modes.map(m => ({ value: m, label: modeLabel(t, m) }))} />}
        {comforts.length > 1 && <SelectField compact label={t('f_comfort')} value={comfort} disabled={ro} onChange={(c) => c && set({ comfort: c })}
          options={comforts.map(c => ({ value: c, label: t(`comfort_${c}`) }))} />}
      </div>
      {vehicle && (
        <p className="ui-muted tt-spec">
          {t('vehicle_spec', { mass: Math.round(vehicle.mass / 1000), length: Math.round(vehicle.length), speed: Math.round(vehicle.max_speed * 3.6), power: Math.round(powerOf(curveFor(vehicle, mode, comfort)) / 1000) })}
          {' · '}<a className="ui-link" href={vehicleUrl(entry.key)} target="_blank" rel="noopener" title={t('vehicle_show_title')}>{t('vehicle_show')}</a>
        </p>
      )}
      {train.vehicle && !entry && <Message tone="warn">{t('vehicle_missing')}</Message>}
    </>
  )
}

/** What a point is shown by: its place's name, else the name it was given. */
const shown = (stations, point) => (point ? placeOf(stations, point)?.name ?? '?' : '?')

/** The choice of a station's track: any, or one of its tracks — for a halt, the tracks of its platforms. */
function trackOptions(t, station) {
  if (!station) return []
  if (station.kind === 'halt') return [...new Set(station.platforms.map(p => p.trackId))].map(id => ({ value: id, label: station.platforms.find(p => p.trackId === id).code ? t('track_of_platform', { code: station.platforms.find(p => p.trackId === id).code }) : t('track_platform') }))
  return station.tracks.map(tr => ({ value: tr.id, label: tr.platforms.length ? t('track_n_platform', { n: tr.label }) : t('track_n', { n: tr.label }) }))
}

/**
 * The train's way: where it begins — a station, a buffer stop or a boundary
 * of the planning area —, the points on the way — stations and halts, a stop
 * or a pass, how long it stands, a departure it waits for —, where it ends —
 * a station, a buffer stop or a boundary. Each with its track, or any; and
 * from each to the next the way it prefers, an itinerary of the variant's
 * signalling, or the shortest. A way preferred that the run could not take
 * is said under it.
 */
function RouteCard({ t, train, stations, record, run, problems, ro, update }) {
  const points = train.points
  const last = points.length - 1
  const ends = stations.filter(s => s.kind !== 'halt')
  const nameOf = (s) => (s.kind === 'halt' ? t('halt_name', { name: s.name }) : s.kind === 'end' ? t(`${s.end.kind}_name`, { name: s.name }) : s.name)
  // each place by its id; its name is what it is shown by
  const endOptions = ends.map(s => ({ value: s.id, label: nameOf(s) }))
  // a buffer stop or a boundary is no place to pass
  const allOptions = stations.filter(s => s.kind !== 'end').map(s => ({ value: s.id, label: nameOf(s) }))
  const setPoints = (fn) => update(tr => ({ ...tr, points: fn(tr.points) }))
  // A point's place or track changed: the ways preferred to and from it are no longer its.
  const setPoint = (i, patch, at = null) => setPoints(ps => ps.map((p, j) => {
    const moved = !!at || 'trackId' in patch
    if (j === i) return { ...(at ? atPlace(p, at) : p), ...patch, ...(moved ? { itineraryId: null } : {}) }
    return moved && j === i - 1 ? { ...p, itineraryId: null } : p
  }))
  const problemAt = (i) => problems.find(p => p.point === i)
  // a place the variant does not have stays in the choice, by its id
  const valueOf = (p) => (p ? placeIdOf(p) : null)
  const withMissing = (options, p) => {
    const value = valueOf(p)
    return value && !options.some(o => o.value === value) ? [{ value, label: t('station_not_in_net', { name: value.slice(0, 8) }) }, ...options] : options
  }
  const place = (id) => stationById(stations, id)

  const start = points[0] ?? null
  const end = points.length >= 2 ? points[last] : null
  const setStart = (id) => setPoints(ps => (ps.length ? [atPlace({ ...ps[0], trackId: null }, place(id)), ...ps.slice(1)] : [newPoint(place(id))]))
  const setEnd = (id) => setPoints(ps => (ps.length >= 2 ? [...ps.slice(0, -1), atPlace({ ...ps[ps.length - 1], trackId: null }, place(id))] : [...ps, newPoint(place(id))]))
  const addVia = (id) => setPoints(ps => [...ps.slice(0, -1), newPoint(place(id), { dwell: 30 }), ps[ps.length - 1]])
  const move = (i, by) => setPoints(ps => { const out = [...ps]; [out[i], out[i + by]] = [out[i + by], out[i]]; return out })
  const remove = (i) => setPoints(ps => ps.filter((_, j) => j !== i))

  // The way preferred from point i to the next: an itinerary between their stopping places, or the shortest.
  const legRow = (i) => {
    if (i >= last || !points[i + 1]) return null
    const p = points[i]
    const options = itineraryOptions(record, stations, train, i)
    if (!options.length && !p.itineraryId) return null
    const choices = options.map(o => ({ value: o.id, label: o.name ?? o.id.slice(0, 8) }))
    if (p.itinerary && !options.some(o => o.id === p.itinerary)) choices.unshift({ value: p.itinerary, label: t('itinerary_not_in_net') })
    const state = run?.route?.preferred?.[i]
    return (
      <div className="tt-point tt-point-leg">
        <div className="ui-fields tt-point-fields">
          <SelectField compact wide label={t('preferred_way', { to: placeOf(stations, points[i + 1])?.name ?? '?' })} value={p.itineraryId ?? null} empty={t('shortest_way')}
            options={choices} disabled={ro} onChange={(v) => setPoints(ps => ps.map((x, j) => (j === i ? { ...x, itinerary: v } : x)))} />
        </div>
        {(state === 'other' || state === 'missing') && <p className="ui-muted tt-point-problem">{t(`preferred_${state}`)}</p>}
      </div>
    )
  }

  const endRow = (kind, point, i, onStation) => {
    const station = point ? placeOf(stations, point) : null
    return (
      <div className={`tt-point tt-point-${kind}`}>
        <span className="tt-point-mark" aria-hidden="true" />
        <div className="ui-fields tt-point-fields">
          <SelectField compact label={t(kind === 'start' ? 'start' : 'end')} value={valueOf(point)} empty={t('choose_station')} disabled={ro || (kind === 'end' && !start)}
            options={withMissing(endOptions, point)} onChange={(v) => v && place(v) && onStation(v)} />
          {point && <SelectField compact label={t('track')} value={point.trackId} empty={t('track_any')} disabled={ro || !station} options={trackOptions(t, station)}
            onChange={(v) => setPoint(i, { trackId: v })} />}
        </div>
        {point && problemAt(i) && <p className="ui-error tt-point-problem">{t(`problem_${problemAt(i).key}`)}</p>}
      </div>
    )
  }

  return (
    <section className="tt-card">
      <h2><InfoTitle text={t('card_route')} info={t('route_lead')} label={t('info')} /></h2>
      {!ends.length && <Message tone="warn">{t('no_stations')}</Message>}
      {endRow('start', start, 0, setStart)}
      {legRow(0)}
      {points.slice(1, -1).map((p, k) => {
        const i = k + 1
        const station = placeOf(stations, p)
        return (
          <Fragment key={p.id}>
          <div className={`tt-point tt-point-${p.stop ? 'stop' : 'pass'}`}>
            <span className="tt-point-mark" aria-hidden="true" />
            <div className="ui-fields tt-point-fields">
              <SelectField compact label={t('via')} value={valueOf(p)} disabled={ro} options={withMissing(allOptions, p)}
                onChange={(v) => v && place(v) && setPoint(i, { trackId: null }, place(v))} />
              <SelectField compact label={t('track')} value={p.trackId} empty={t('track_any')} disabled={ro || !station} options={trackOptions(t, station)}
                onChange={(v) => setPoint(i, { trackId: v })} />
            </div>
            <div className="tt-point-more">
              <Checkbox label={t('stops_here')} checked={stopsAt(p)} disabled={ro || p.reverse} onChange={(v) => setPoint(i, { stop: v })} />
              <Checkbox label={t('reverses_here')} checked={Boolean(p.reverse)} disabled={ro} onChange={(v) => setPoint(i, v ? { reverse: true, turnaround: p.turnaround ?? TURNAROUND } : { reverse: false, turnaround: undefined })} />
              {p.reverse && <NumberField compact label={t('turnaround_s')} value={p.turnaround ?? TURNAROUND} min={0} step={60} disabled={ro} onChange={(v) => setPoint(i, { turnaround: v ?? TURNAROUND })} />}
              {p.stop && !p.reverse && <NumberField compact label={t('dwell_s')} value={p.dwell} min={0} step={15} disabled={ro} onChange={(v) => setPoint(i, { dwell: v ?? 0 })} />}
              {stopsAt(p) && <ClockField t={t} label={t('waits_for')} value={p.departure} empty disabled={ro} onChange={(v) => setPoint(i, { departure: v })} />}
              {!ro && (
                <span className="ui-row tt-point-tools">
                  <IconButton label={t('move_up')} icon={<UpIcon />} variant="ghost" size="small" disabled={i <= 1} onClick={() => move(i, -1)} />
                  <IconButton label={t('move_down')} icon={<DownIcon />} variant="ghost" size="small" disabled={i >= last - 1} onClick={() => move(i, 1)} />
                  <IconButton label={t('remove')} icon={<TrashIcon />} variant="ghost" size="small" onClick={() => remove(i)} />
                </span>
              )}
            </div>
            {problemAt(i) && <p className="ui-error tt-point-problem">{t(`problem_${problemAt(i).key}`)}</p>}
          </div>
          {legRow(i)}
          </Fragment>
        )
      })}
      {!ro && end && (
        <div className="tt-point tt-point-add">
          <span className="tt-point-mark" aria-hidden="true" />
          <div className="ui-fields tt-point-fields">
            <SelectField compact label={t('via_add')} value={null} empty={t('choose_station')} options={allOptions} onChange={(v) => v && addVia(v)} />
          </div>
        </div>
      )}
      {endRow('end', end, last, setEnd)}
      {problems.some(p => p.key === 'too_few_points') && start && <p className="ui-muted">{t('problem_too_few_points')}</p>}
    </section>
  )
}

/** A span of time as one says it: 30 s, 4 min 10 s, 1 h 05 min. */
function duration(t, seconds) {
  const s = Math.round(seconds)
  if (s < 60) return t('span_s', { s })
  if (s < 3600) return s % 60 ? t('span_min_s', { m: Math.floor(s / 60), s: s % 60 }) : t('span_min', { m: s / 60 })
  return t('span_h_min', { h: Math.floor(s / 3600), m: String(Math.round((s % 3600) / 60)).padStart(2, '0') })
}

/** A time: hours and minutes, the seconds small after them. */
function Clock({ value }) {
  if (value == null) return null
  const s = Math.round(value)
  return <span className="tt-clock">{formatClock(s)}<small>{String(s % 60).padStart(2, '0')}</small></span>
}

/** A signal as the plan names it: its area's number and its name. */
const signalName = (record, id) => {
  const s = (record?.signalling?.collections?.signals ?? []).find(x => x.id === id)
  return s ? `${s.areaNumber ?? ''}${s.name ?? ''}` || '?' : null
}

/**
 * The blocks the train holds: where it takes another route from a signal
 * than its own, as another train holds that; where it waits for one another
 * holds — at its start, at a stop, before a signal — and for which trains; where it holds
 * one another holds at the same time, a conflict, with the time both hold it.
 */
function OccupancyCard({ t, train, run, record, stations, titles }) {
  const { blocks, waits = [], detours = [], conflicts = [] } = run
  const names = (ids) => ids.map(id => titles.get(id) ?? '?').join(', ')
  const waitLine = (w) => {
    const of = { wait: duration(t, w.wait), trains: names(w.because) }
    if (w.point === 0) return t('wait_start', of)
    if (w.point != null) return t('wait_stop', { ...of, station: shown(stations, train.points[w.point]) })
    return t('wait_signal', { ...of, signal: signalName(record, w.signalId) ?? '?' })
  }
  const detourLine = (d) => {
    const route = record?.signalling?.collections?.routes?.find(r => r.id === d.routeId)
    return t('detour_signal', { signal: signalName(record, d.signalId) ?? '?', target: signalName(record, route?.targetSignalId) ?? '?', trains: names(d.because) })
  }
  const blockName = (i) => (blocks[i]?.signalId ? t('block_from', { signal: signalName(record, blocks[i].signalId) }) : t('block_start'))
  const sectionName = (id) => record?.signalling?.collections?.trackSections?.find(x => x.id === id)?.name ?? '?'
  // one line for each other train, block and track section, the times they share
  const seen = new Map()
  for (const c of conflicts) {
    const key = `${c.other}|${c.block}|${c.section ?? ''}`
    const was = seen.get(key)
    seen.set(key, was ? { ...was, begin: Math.min(was.begin, c.begin), end: Math.max(was.end, c.end) } : c)
  }
  const met = [...seen.values()]
  return (
    <section className="tt-card">
      <h2>{t('card_occupancy')}</h2>
      <p className="ui-muted">{t(blocks.length > 1 ? 'blocks_n' : 'blocks_one', { n: blocks.length })}</p>
      {(waits.length > 0 || detours.length > 0) && (
        <ul className="tt-waits">
          {detours.map((d, i) => <li key={`d${i}`}>{detourLine(d)}</li>)}
          {waits.map((w, i) => <li key={i}>{waitLine(w)}</li>)}
          {run.delay > 0.5 && <li><strong>{t('wait_delay', { delay: duration(t, run.delay) })}</strong></li>}
        </ul>
      )}
      {met.length > 0 && (
        <>
          <Message tone="warn">{t('conflicts_n', { n: met.length })}</Message>
          <ul className="tt-waits tt-conflicts">
            {met.slice(0, 8).map((c, i) => (
              <li key={i}>{t(c.section ? 'conflict_line_section' : 'conflict_line', { train: names([c.other]), block: blockName(c.block), section: c.section ? sectionName(c.section) : '', from: formatClock(c.begin, { seconds: true }), to: formatClock(c.end, { seconds: true }) })}</li>
            ))}
          </ul>
        </>
      )}
      {run.headway && (
        <Message tone="warn">{t('headway_short', {
          place: record?.endMarks?.find(m => m.id === run.headway.place)?.name ?? t('boundary'), train: names([run.headway.after]),
          gap: duration(t, run.headway.gap), least: duration(t, run.headway.least),
        })}</Message>
      )}
      {!waits.length && !detours.length && !met.length && !run.headway && <p className="ui-muted">{t('blocks_free')}</p>}
    </section>
  )
}

/**
 * The train's times as it runs: a row for every station along its way —
 * where it stops, its arrival and departure; where it passes, the time it
 * passes, and the way to make it stop there —, what keeps it from running,
 * and its running time, length, speed and energy.
 */
function TimesCard({ t, language, train, run, stations, problems, ro, update }) {
  const stopAt = (row) => update(tr => {
    // a point it passes stops; a station it only runs through becomes one
    if (row.point != null) return { ...tr, points: tr.points.map((p, i) => (i === row.point ? { ...p, stop: true, dwell: p.dwell || 30 } : p)) }
    const at = insertionIndex(run, row.offset)
    const points = [...tr.points]
    const station = stationById(stations, row.key)
    if (station) points.splice(at, 0, newPoint(station, { dwell: 30 }))
    return { ...tr, points }
  })
  let body
  if (problems.length) {
    body = <Message tone="warn">{problems.filter(p => p.point == null).map(p => t(`problem_${p.key}`)).join(' ') || t('problems_in_route')}</Message>
  } else if (!run) {
    body = <p className="ui-muted">{t('running')}</p>
  } else if (run.failedAt != null) {
    body = <Message tone="warn">{t('no_way', { station: shown(stations, train.points[run.failedAt]) })}</Message>
  } else if (run.error) {
    body = <Message tone="error">{t(`error_${run.error.code}`, { message: run.error.message })}</Message>
  } else if (run.problems) {
    body = <Message tone="warn">{t('problems_in_route')}</Message>
  }
  const rows = run?.rows
  const final = run?.result?.final
  const length = run?.request?.path.length
  const time = rows ? rows[rows.length - 1].arrival - rows[0].departure : null
  const dwell = rows ? rows.reduce((s, r) => s + (r.arrival != null && r.departure != null ? r.departure - r.arrival : 0), 0) : 0
  const gaps = run?.properties?.gaps
  // The mode the run was computed with, where the wire along the way chose it or lacks for it (decision 0008).
  const traction = run?.properties?.traction
  const trackLabel = (row) => {
    const station = stationById(stations, row.key)
    return station?.tracks.find(tr => tr.id === row.track)?.label ?? station?.platforms.find(p => p.trackId === row.track)?.code ?? ''
  }
  return (
    <section className="tt-card">
      <h2>{t('card_times')}</h2>
      {body}
      {rows && !problems.length && (
        <>
          <table className="tt-table">
            <thead><tr><th>{t('station')}</th><th>{t('track_short')}</th><th>{t('arrival')}</th><th>{t('departure')}</th><th aria-label={t('stop')} /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.key}-${i}`} className={r.stop ? 'tt-row-stop' : 'tt-row-pass'}>
                  <td title={r.name}>{r.name}</td>
                  <td>{r.stop ? trackLabel(r) : ''}</td>
                  <td>{r.stop ? <Clock value={r.arrival} /> : null}</td>
                  <td>{r.stop ? <Clock value={r.departure} /> : <span className="tt-pass"><Clock value={r.departure} /></span>}</td>
                  <td className="tt-row-end">
                    {r.stop
                      ? (r.arrival != null && r.departure != null && <span className="ui-muted">{duration(t, r.departure - r.arrival)}</span>)
                      : (!ro && <Button size="small" variant="ghost" onClick={() => stopAt(r)}>{t('stop_here')}</Button>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="tt-facts">
            <dt>{t('running_time')}</dt><dd><strong>{duration(t, time)}</strong></dd>
            <dt>{t('distance')}</dt><dd>{formatDistance(length, language)}</dd>
            <dt>{t('mean_speed')}</dt><dd>{Math.round(length / Math.max(time - dwell, 1) * 3.6)} km/h</dd>
            <dt>{t('energy')}</dt><dd>{(final.energy_consumption / 3.6e6).toLocaleString(language, { maximumFractionDigits: 1 })} kWh</dd>
          </dl>
          {traction && (traction.auto || traction.unpowered.length > 0) && (
            <Message tone={traction.unpowered.length ? 'warn' : 'info'}>
              {[traction.auto && t('traction_by_wire', { mode: modeLabel(t, traction.mode) }),
                traction.unpowered.length && t('traction_unpowered', { mode: modeLabel(t, traction.mode), length: formatDistance(traction.unpowered.reduce((s, g) => s + g.end - g.begin, 0), language) })].filter(Boolean).join(' ')}
            </Message>
          )}
          {gaps && (gaps.heights.length > 0 || gaps.speed.length > 0) && (
            <Message tone="info">
              {[gaps.heights.length && t('gaps_heights', { length: formatDistance(gaps.heights.reduce((s, g) => s + g.end - g.begin, 0), language) }),
                gaps.speed.length && t('gaps_speed', { length: formatDistance(gaps.speed.reduce((s, g) => s + g.end - g.begin, 0), language) })].filter(Boolean).join(' ')}
            </Message>
          )}
        </>
      )}
    </section>
  )
}
