import { Button, IconButton, inLocalVersion, Message, NumberField, OnlineOnly, Section, SelectField, TextField, TrashIcon } from '@rail-across/ui'
import { InfoPanel } from '../Info.jsx'
import { curveFor, modeLabel, powerOf } from '@rail-across/vehicles'
import { vehicleUrl } from '../suite.js'
import { formatDistance } from '@rail-across/running-times'

/**
 * The net it runs over — the variant's, or one of OSRD's the server holds,
 * offered where there is one —; the train to simulate: its vehicle from the catalogue — shown in the
 * Fahrzeug-Editor, in a tab of its own —, with the traction
 * mode it runs in — the net does not say yet where there is which overhead
 * line — and the comfort its curve is for; where it starts, the stops on the way
 * with how long it stands, where it ends — each a signal, a platform, a
 * station of OSRD's net or a point picked on the map —, its margin and how it is spread; the path
 * found over the net, what the net lacks along it, and the button that runs it.
 * `children` follow in the same panel: the result (RuntimeResult, `bare`).
 */
export default function RuntimeTrain(props) {
  const { children, t, language, nets, netId, chooseNet, netLoading, netError, places, catalogue, entry, vehicle, chooseVehicle, modes, mode, comforts, comfort, setTraction, start, setStart, end, setEnd, stops, setStops, margin, setMargin, marginText, distribution, setDistribution, picking, setPicking, route, run, stale, busy, go } = props
  const length = route?.path ? route.offsets.at(-1) : null
  const gaps = run?.properties?.gaps
  const traction = run?.properties?.traction
  return (
    <InfoPanel title={t('section_train')} info={t(netId == null ? 'section_train_intro' : 'section_train_intro_osrd')} label={t('info')}
      foot={<Button variant="primary" disabled={!route?.path || marginText == null || busy || !vehicle} onClick={go}>{busy ? t('running') : t('run')}</Button>}>
      {(nets.length > 0 || netId != null) && (
        <Section title={t('net')}>
          <SelectField wide label={t('net')} value={netId} empty={t('net_variant')} onChange={chooseNet}
            options={[...nets.map(n => ({ value: n.id, label: t('net_osrd', { name: n.name }) })), ...(netId != null && !nets.some(n => n.id === netId) ? [{ value: netId, label: netId }] : [])]} />
          {netLoading && <p className="ui-muted">{t('net_loading')}</p>}
          {netError && <Message tone="error">{t('net_failed')}</Message>}
        </Section>
      )}
      {/* The local version (decision 0028) holds no OSRD nets: the choice greyed out, the variant's net run over. */}
      {inLocalVersion() && (
        <Section title={t('net')}>
          <OnlineOnly>
            <SelectField wide label={t('net')} value={null} empty={t('net_variant')} onChange={() => {}} options={[]} />
          </OnlineOnly>
        </Section>
      )}
      <Section title={t('vehicle')} actions={entry && <a className="ui-link" href={vehicleUrl(entry.key)} target="_blank" rel="noopener" title={t('vehicle_show_title')}>{t('vehicle_show')}</a>}>
        {catalogue.loading ? <p className="ui-muted">{t('loading')}</p> : !vehicle ? <Message tone="warn">{t('fleet_empty')}</Message> : <>
          <div className="ui-fields">
            <SelectField wide label={t('vehicle')} value={entry.key} onChange={(k) => k && chooseVehicle(k)}
              options={catalogue.entries.map(e => ({ value: e.key, label: e.source === 'osrd' ? `${e.vehicle.name} (OSRD)` : e.vehicle.name }))} />
            {modes.length > 1 && <SelectField compact label={t('f_mode')} value={mode} onChange={(m) => m && setTraction(tr => ({ ...tr, mode: m }))}
              options={modes.map(m => ({ value: m, label: modeLabel(t, m) }))} />}
            {comforts.length > 1 && <SelectField compact label={t('f_comfort')} value={comfort} onChange={(c) => c && setTraction(tr => ({ ...tr, comfort: c }))}
              options={comforts.map(c => ({ value: c, label: t(`comfort_${c}`) }))} />}
          </div>
          <p className="ui-muted sim-spec">{t('vehicle_spec', { mass: Math.round(vehicle.mass / 1000), length: Math.round(vehicle.length), speed: Math.round(vehicle.max_speed * 3.6), power: Math.round(powerOf(curveFor(vehicle, mode, comfort)) / 1000) })}</p>
        </>}
      </Section>

      <Section title={t('journey')}>
        <PlaceField label={t('start')} place={start} onChange={setStart} kind="start" {...{ places, picking, setPicking, t }} />
        {stops.map((s, i) => (
          <div key={s.key} className="sim-stop-row">
            <span className="sim-stop-label" title={s.place.label}>{s.place.label}</span>
            <NumberField compact label={t('dwell')} value={s.duration} min={0} step={5}
              onChange={(v) => setStops(list => list.map((x, j) => (j === i ? { ...x, duration: v ?? 0 } : x)))} />
            <IconButton label={t('remove')} icon={<TrashIcon />} variant="ghost" size="small" onClick={() => setStops(list => list.filter((_, j) => j !== i))} />
          </div>
        ))}
        <AddStop {...{ places, picking, setPicking, setStops, t }} />
        <PlaceField label={t('end')} place={end} onChange={setEnd} kind="end" {...{ places, picking, setPicking, t }} />
        {route?.failedAt != null && <Message tone="warn">{t('no_way', { place: route.failedAt === stops.length + 1 ? t('end') : t('stop_n', { n: route.failedAt }) })}</Message>}
        {length != null && <p className="ui-muted">{t('path_length', { length: formatDistance(length, language), tracks: route.path.length })}</p>}
      </Section>

      <Section title={t('margin')}>
        <div className="ui-fields">
          <TextField compact label={t('margin_value')} value={margin} onChange={setMargin} hint={marginText == null ? t('margin_invalid') : undefined} placeholder="5 %" />
          <SelectField compact label={t('distribution')} value={distribution} onChange={(v) => v && setDistribution(v)}
            options={[{ value: 'mareco', label: t('distribution_mareco') }, { value: 'linear', label: t('distribution_linear') }]} />
        </div>
      </Section>

      {run?.error && !stale && <Message tone="error">{t(`error_${run.error.code}`, { message: run.error.message })}</Message>}
      {traction && !stale && (traction.auto || traction.unpowered.length > 0) && (
        <Message tone={traction.unpowered.length ? 'warn' : 'info'}>
          {[traction.auto && t('traction_by_wire', { mode: modeLabel(t, traction.mode) }),
            traction.unpowered.length && t('traction_unpowered', { mode: modeLabel(t, traction.mode), length: formatDistance(traction.unpowered.reduce((s, g) => s + g.end - g.begin, 0), language) })].filter(Boolean).join(' ')}
        </Message>
      )}
      {gaps && !stale && (gaps.heights.length > 0 || gaps.speed.length > 0) && (
        <Message tone="info">
          {[gaps.heights.length && t(netId == null ? 'gaps_heights' : 'gaps_heights_osrd', { length: formatDistance(gaps.heights.reduce((s, g) => s + g.end - g.begin, 0), language) }),
            gaps.speed.length && t(netId == null ? 'gaps_speed' : 'gaps_speed_osrd', { length: formatDistance(gaps.speed.reduce((s, g) => s + g.end - g.begin, 0), language) })].filter(Boolean).join(' ')}
        </Message>
      )}
      {children}
    </InfoPanel>
  )
}

/** The places to choose from: OSRD's stations, the signals and the platforms. */
const listed = (places) => [...(places.stations ?? []), ...places.signals, ...places.platforms]

/** A place: chosen from the stations, signals and platforms, or picked on the map. */
function PlaceField({ label, place, onChange, kind, places, picking, setPicking, t }) {
  const options = [
    ...listed(places).map(p => ({ value: p.id, label: p.label })),
    ...(place?.id.startsWith('map:') ? [{ value: place.id, label: place.label }] : []),
  ]
  const find = (id) => listed(places).find(p => p.id === id) ?? (place?.id === id ? place : null)
  return (
    <div className="sim-place">
      <SelectField wide label={label} value={place?.id ?? null} empty={t('choose')} options={options} onChange={(id) => onChange(id ? find(id) : null)} />
      <Button size="small" active={picking === kind} onClick={() => setPicking(picking === kind ? null : kind)}>{t('on_map')}</Button>
    </div>
  )
}

/** A stop added: a place from the lists, or one picked on the map. */
function AddStop({ places, picking, setPicking, setStops, t }) {
  const all = listed(places)
  return (
    <div className="sim-place">
      <SelectField wide label={t('add_stop')} value={null} empty={t('choose')} options={all.map(p => ({ value: p.id, label: p.label }))}
        onChange={(id) => { const place = all.find(p => p.id === id); if (place) setStops(list => [...list, { key: `${Date.now()}`, place, duration: 30 }]) }} />
      <Button size="small" active={picking === 'stop'} onClick={() => setPicking(picking === 'stop' ? null : 'stop')}>{t('on_map')}</Button>
    </div>
  )
}
