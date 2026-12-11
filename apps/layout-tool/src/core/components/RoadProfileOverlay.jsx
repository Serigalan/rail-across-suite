import { useEffect, useMemo, useRef, useState } from 'react'
import { drafted, setRoadHeights as setRoadHeightsKept } from '../storage'
import { useRoads } from '../hooks/useStore'
import { roadHeight, roadProfile } from '@rail-across/core/road'
import { GIVEN_MODES, pointAtStation, verticalCurves, verticalCurveOverlaps } from '@rail-across/core/track'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { routeProfile, trackAsRoute } from '../utils/elevation'
import { loadSettings, saveSettings, clamp } from '../utils/common'
import { useI18n } from '../locales/i18nContext'
import { useMap } from '../map/MapContext'
import usePreview from '../map/usePreview'
import { fitToTracks } from '../map/mapRenderUtils'
import { PALETTE } from '../styles/palette'
import { gradeLabel } from './chart/grade'
import CloseButton from './form/CloseButton'
import InfoTip from './form/InfoTip'
import ElevationSection from './ElevationSection'
import ElevationTable from './ElevationTable'
import { groundAt as sampleGround } from './panels/road/roadTerrain'

// Edited in place: not committed until Committen at the panel's foot (decision 0017).
const setRoadHeights = drafted(setRoadHeightsKept)

const EXAGGERATIONS = [1, 2, 5, 10, 20]
const SPLIT_DEFAULT = 0.5
const SPLIT_MIN = 0.2
const SPLIT_MAX = 0.8
const MAP_FIT_PAD = 30
/** How far apart the terrain is read along the axis [m]. */
const GROUND_EVERY = 2
const NONE = []
const EMPTY_MAP = new Map()
const r3 = (x) => Math.round(x * 1000) / 1000

// The road's height points on the map, the selected ones red, and the cursor's station.
const POINTS_SOURCE = 'road-profile-points-source'
const CURSOR_SOURCE = 'road-profile-cursor-source'
const LAYERS = [{
  sourceId: POINTS_SOURCE,
  layer: {
    id: 'road-profile-points-layer', type: 'circle',
    paint: {
      'circle-radius': ['match', ['get', 'state'], 'selected', 6, 4.5],
      'circle-color': ['match', ['get', 'state'], 'selected', PALETTE.heightPointSelected, PALETTE.heightPoint],
      'circle-stroke-width': 1.5,
      'circle-stroke-color': PALETTE.white,
    },
  },
}, {
  sourceId: CURSOR_SOURCE,
  layer: {
    id: 'road-profile-cursor-layer', type: 'circle',
    paint: { 'circle-radius': 6, 'circle-color': PALETTE.mapHover, 'circle-stroke-width': 2, 'circle-stroke-color': PALETTE.white },
  },
}]

/** The terrain samples [{ station, z|null }] cut into runs where it has a height. */
function runsOf(samples) {
  const runs = []
  let run = []
  for (const p of samples) {
    if (!Number.isFinite(p.z)) { if (run.length) runs.push(run); run = []; continue }
    run.push(p)
  }
  if (run.length) runs.push(run)
  return runs
}

/** The terrain's height at a station, straight between two samples; null beside them or beside a gap. */
function groundHeight(samples, s) {
  if (!samples.length) return null
  let lo = 0, hi = samples.length - 1
  if (s < samples[lo].station || s > samples[hi].station) return null
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (samples[m].station <= s) lo = m; else hi = m }
  const a = samples[lo], b = samples[hi]
  if (!Number.isFinite(a.z) || !Number.isFinite(b.z)) return null
  const t = b.station > a.station ? (s - a.station) / (b.station - a.station) : 0
  return a.z + t * (b.z - a.z)
}

/**
 * A road's gradient over the whole map area (decision 0027), as a track's
 * Höhenplan is (ElevationOverlay): a divider across the middle, dragged to
 * share the room out; above it the longitudinal section or the map, below it
 * the table of the height points or the section again.
 *
 * The section draws the terrain under the axis behind the gradient (read
 * from the terrain source chosen in the settings, every 2 m), the height
 * points with their heights, the vertical curves and each stretch's gradient.
 * A click picks a point, Ctrl/Shift-click adds to the selection, a double
 * click on the gradient adds a point there; the table types station, height,
 * the gradients either side and the curve's radius. The selected inner points
 * are deleted from the bar. A road without a gradient is offered one from the
 * terrain at its two ends.
 *
 * What is edited waits for Committen at the panel's foot (decision 0017).
 * The road has no rules for its gradient here and no locks.
 */
export default function RoadProfileOverlay({ roadId, onClose }) {
  const { t, fill, num } = useI18n()
  const map = useMap()
  const roads = useRoads()
  const road = roads.find(r => r.id === roadId) ?? null
  const resolved = useMemo(() => (road ? trackAsRoute(road) : null), [road])
  const profile = useMemo(() => (resolved ? routeProfile(resolved) : null), [resolved])
  const points = profile?.points ?? NONE
  const curves = useMemo(() => verticalCurves(points), [points])
  const overlaps = useMemo(() => verticalCurveOverlaps(points), [points])

  const [exaggeration, setExaggeration] = useState(10)
  const [selection, setSelection] = useState([])
  const [cursor, setCursor] = useState(null)
  const [given, setGiven] = useState('sz')
  const rootRef = useRef(null)
  const upperBarRef = useRef(null)
  const dividerRef = useRef(null)

  const remember = (patch) => { try { saveSettings(patch) } catch { /* kept for this session only */ } }
  const [upper, setUpper] = useState(() => { try { return loadSettings().roadProfileUpper === 'map' ? 'map' : 'profile' } catch { return 'profile' } })
  const [lower, setLower] = useState(() => { try { return loadSettings().roadProfileLower === 'profile' ? 'profile' : 'table' } catch { return 'table' } })
  const [split, setSplit] = useState(() => {
    try { const v = Number(loadSettings().elevationSplit); return v >= SPLIT_MIN && v <= SPLIT_MAX ? v : SPLIT_DEFAULT } catch { return SPLIT_DEFAULT }
  })
  const chooseUpper = (v) => { setUpper(v); remember({ roadProfileUpper: v }) }
  const chooseLower = (v) => { setLower(v); remember({ roadProfileLower: v }) }
  const startSplit = (e) => {
    const box = rootRef.current?.getBoundingClientRect()
    if (!box || e.button !== 0) return
    e.preventDefault()
    let last = split
    const move = (ev) => { last = clamp((ev.clientY - box.top) / box.height, SPLIT_MIN, SPLIT_MAX); setSplit(last) }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      remember({ elevationSplit: last })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const resetSplit = () => { setSplit(SPLIT_DEFAULT); remember({ elevationSplit: SPLIT_DEFAULT }) }

  // ── The terrain under the axis: read again only when the axis changes ──
  const [ground, setGround] = useState({ key: null, samples: NONE, state: null })
  const elements = road?.elements
  const epsg = road?.epsg
  useEffect(() => {
    if (!elements || !epsg) return undefined
    let live = true
    const axis = roadProfile({ elements, epsg }, GROUND_EVERY)
    sampleGround(axis.map(p => p.point), epsg)
      .then(zs => { if (live) setGround({ key: elements, samples: axis.map((p, i) => ({ station: p.station, z: zs[i] })), state: null }) })
      .catch(() => { if (live) setGround({ key: elements, samples: NONE, state: 'failed' }) })
    return () => { live = false }
  }, [elements, epsg])
  // Busy until what was read belongs to the axis as it is now.
  const samples = ground.key === elements ? ground.samples : NONE
  const groundState = ground.key === elements ? ground.state : 'busy'
  const runs = useMemo(() => runsOf(samples), [samples])
  const groundAt = (s) => groundHeight(samples, s)

  // ── When the section fits its view anew ──
  // Points coming or going other than by an edit here (a proposed gradient,
  // the terrain arriving) count up `gen`; a point added or deleted here does not.
  const fitCount = points.length + (runs.length ? 1 : 0)
  const [fit, setFit] = useState({ n: fitCount, gen: 0, expect: null })
  if (fit.n !== fitCount) setFit(f => ({ n: fitCount, gen: f.expect === fitCount ? f.gen : f.gen + 1, expect: null }))
  const keepView = (n) => setFit(f => ({ ...f, expect: f.n + n }))

  const [shownId, setShownId] = useState(roadId)
  if (shownId !== roadId) { setShownId(roadId); setSelection([]) }

  // ── Writing: the road's own height points ──
  const heights = road?.heights ?? NONE
  /** A point solved by the table (`r`: { station, z }) and its curve (`fields.rv`, null none), written back. */
  const writePoint = (p, r, fields = {}) => {
    const next = heights.map((h, i) => {
      if (i !== p.owner.index) return h
      const q = { station: r3(r.station), z: r.z, ...(h.rv != null ? { rv: h.rv } : {}) }
      if (fields.rv !== undefined) { if (fields.rv == null) delete q.rv; else q.rv = fields.rv }
      return q
    })
    setRoadHeights(road.id, next)
  }
  const insertPoint = (c) => {
    setRoadHeights(road.id, c.heights)
    keepView(1)
    setSelection([c.index])
  }
  const select = (indices) => setSelection(indices)
  const pick = (i, e) => {
    if (e?.shiftKey || e?.ctrlKey || e?.metaKey) select(selection.includes(i) ? selection.filter(x => x !== i) : [...selection, i])
    else select([i])
  }
  // Only the two ends have to stay: the gradient runs from one to the other.
  const deletable = selection.filter(i => i > 0 && i < points.length - 1)
  const remove = () => {
    if (!deletable.length) return
    const gone = new Set(deletable.map(i => points[i].owner.index))
    setRoadHeights(road.id, heights.filter((_, i) => !gone.has(i)))
    keepView(-deletable.length)
    select([])
  }
  // A first gradient: the terrain's height at the road's two ends, to the cm.
  const length = profile?.length ?? 0
  const endZ = (s) => {
    const known = samples.filter(p => Number.isFinite(p.z))
    if (!known.length) return null
    const near = known.reduce((b, p) => (Math.abs(p.station - s) < Math.abs(b.station - s) ? p : b))
    return Math.round(near.z * 100) / 100
  }
  const canPropose = samples.some(p => Number.isFinite(p.z))
  const propose = () => {
    const a = endZ(0), b = endZ(length)
    if (a == null || b == null) return
    setRoadHeights(road.id, [{ station: 0, z: a }, { station: r3(length), z: b }])
  }

  // ── On the map: the height points, the selection red, the cursor's station ──
  const preview = usePreview(LAYERS, { legend: false })
  const selectedKey = selection.join(',')
  useEffect(() => {
    if (!road) { preview.clear(); return }
    const sel = new Set(selectedKey ? selectedKey.split(',').map(Number) : [])
    const at = (s) => { const q = pointAtStation(road, s); return q ? utmToWgs84(q.utm.easting, q.utm.northing, road.epsg) : null }
    preview.set(POINTS_SOURCE, points.map(p => {
      const c = at(p.station)
      return c && { type: 'Feature', properties: { state: sel.has(p.index) ? 'selected' : 'plain' }, geometry: { type: 'Point', coordinates: c } }
    }).filter(Boolean))
    const c = cursor != null ? at(cursor) : null
    preview.set(CURSOR_SOURCE, c ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } } : null)
  }, [road, points, selectedKey, cursor, preview])

  // Opened, the map tab shows the road in the window between the bar and the divider.
  useEffect(() => {
    const m = upper === 'map' ? map?.current : null
    const bar = upperBarRef.current, divider = dividerRef.current
    if (!m || !bar || !divider || !road) return
    const c = m.getCanvas().getBoundingClientRect()
    const top = bar.getBoundingClientRect().bottom - c.top, bottom = c.bottom - divider.getBoundingClientRect().top
    if (c.height - top - bottom <= 4 * MAP_FIT_PAD) return
    fitToTracks(m, [road], {
      padding: { top: top + MAP_FIT_PAD, bottom: bottom + MAP_FIT_PAD, left: MAP_FIT_PAD, right: MAP_FIT_PAD },
      maxZoom: 17, duration: 500,
    })
  }, [upper]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!road) return null

  const cm = (v) => num(v, { digits: 2 })
  const stretchNote = (s) => `s = ${gradeLabel(s.grade, num)}`
  const curveNote = () => ''
  const overlapNote = (o) => fill('elevation_vcurve_overlap', {
    a: cm(points[o.a].station), b: cm(points[o.b].station), length: cm(o.to - o.from), from: cm(o.from), to: cm(o.to),
  })
  const emptyState = (
    <div className="profile-empty">
      <span>{t('road_profile_none')}</span>
      <button className="ui-btn ui-btn-primary" disabled={!canPropose} onClick={propose}>{t('road_gradient_from_ground')}</button>
      {groundState === 'busy' && <span>{t('road_ground_loading')}</span>}
      {groundState === 'failed' && <span className="form-error">{t('elevation_failed')}</span>}
    </div>
  )
  const sectionOf = () => ({
    viewKey: road.id, exaggeration, points, profile, stubs: NONE, refRuns: NONE, refPoints: NONE, devShown: false,
    refAxis: null, limitZ: 0, curves, overlaps, stretchAt: EMPTY_MAP, curveAt: EMPTY_MAP, linkState: EMPTY_MAP,
    selection, locked: EMPTY_MAP, lockedByHand: () => false, pointNote: () => null, curveNote, stretchNote, overlapNote,
    cursor, setCursor, heightAt: (s) => roadHeight(road, s), sectionStation: null,
    onTrackAt: (s) => (s >= 0 && s <= length ? { part: resolved.parts[0], trackId: road.id, station: s } : null),
    select, onInsert: insertPoint, fitGen: fit.gen, onPick: pick,
    ground: runs, groundAt,
    empty: points.length ? null : emptyState,
  })
  const tabs = (keys, value, choose) => (
    <div className="profile-tabs" role="tablist">
      {keys.map(v => (
        <button key={v} type="button" role="tab" aria-selected={value === v}
          className={`profile-tab${value === v ? ' active' : ''}`} onClick={() => choose(v)}>
          {t(`elevation_view_${v}`)}
        </button>
      ))}
    </div>
  )
  const sectionTools = (
    <>
      <span className="profile-hint"><span className="road-ground-swatch" aria-hidden="true" /> {t('road_profile_ground')}</span>
      {groundState === 'busy' && <span className="profile-hint">{t('road_ground_loading')}</span>}
      {groundState == null && !runs.length && <span className="profile-hint msg-warn">{t('road_profile_no_ground')}</span>}
      <label className="profile-edit">
        {t('elevation_exaggeration')}
        <select className="settings-select" value={exaggeration} onChange={e => setExaggeration(Number(e.target.value))}>
          {EXAGGERATIONS.map(x => <option key={x} value={x}>{x}×</option>)}
        </select>
      </label>
      <InfoTip text={t('road_profile_hint')} />
    </>
  )
  const deleteButton = deletable.length > 0 && (
    <button className="track-table-save-btn profile-delete-btn" title={t('elevation_delete_hint')} onClick={remove}>
      {fill('elevation_delete', { n: deletable.length })}
    </button>
  )

  return (
    <div ref={rootRef} className={`elevation-overlay${upper === 'map' ? ' map-shown' : ''}`}
      style={{ gridTemplateRows: `minmax(0, ${split}fr) auto minmax(0, ${1 - split}fr)` }}>
      <section className="elevation-upper">
        <div className="elevation-bar" ref={upperBarRef}>
          <span className="track-table-title">{fill('road_profile_title', { road: road.name || road.id.slice(0, 8) })}</span>
          {tabs(['profile', 'map'], upper, chooseUpper)}
          <div className="elevation-bar-tools">
            {upper === 'profile' && sectionTools}
            {deleteButton}
            <CloseButton onClick={onClose} />
          </div>
        </div>
        {/* Kept in place under the map tab, so the section keeps its size and view. */}
        <ElevationSection s={sectionOf()} />
      </section>
      <div ref={dividerRef} className="elevation-divider" role="separator" aria-orientation="horizontal"
        title={t('elevation_divider_hint')} onPointerDown={startSplit} onDoubleClick={resetSplit} />
      <section className="elevation-lower">
        <div className="elevation-bar">
          {tabs(['table', 'profile'], lower, chooseLower)}
          <div className="elevation-bar-tools">
            {lower === 'profile' && sectionTools}
            {lower === 'table' && (
              <label className="profile-edit">
                {t('elevation_given')}
                <select className="settings-select" value={given} onChange={e => setGiven(e.target.value)}>
                  {Object.keys(GIVEN_MODES).map(m => <option key={m} value={m}>{t(`elevation_given_${m}`)}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
        {lower === 'profile' ? <ElevationSection s={sectionOf()} /> : (
          <div className="elevation-lower-body">
            {points.length ? (
              <ElevationTable points={points} length={length} onWrite={writePoint} mode={given} roles={EMPTY_MAP}
                noteAt={() => null} stretchAt={EMPTY_MAP} curveAt={EMPTY_MAP} stretchNote={stretchNote} curveNote={curveNote}
                selection={selection} linkState={EMPTY_MAP} onPick={pick} lockable={false} lengthGiven={false} />
            ) : emptyState}
          </div>
        )}
      </section>
    </div>
  )
}
