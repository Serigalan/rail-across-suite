import { useEffect, useMemo, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import { trackLabel } from '@rail-across/core/track'
import { crsName, epsgForLngLat, projectCrsOptions, utmToWgs84, wgs84ToUTM } from '@rail-across/core/geometry'
import { useI18n } from '../locales/i18nContext'
import { useProject } from '../hooks/useStore'
import { loadTracks } from '../storage'
import { PALETTE } from '../styles/palette'
import SpacingChart from '../components/chart/SpacingChart'
import { useMap } from './MapContext'
import useMapEvents from './useMapEvents'
import usePreview from './usePreview'
import { setMeasuring } from './measuring'
import { mapIsLive, pickAt } from './pick'
import { TRACKS_LAYER } from './layerIds'
import { closedArea, pathLength, spacingAt, spacingSummary, trackSpacing } from './measure'

const LAYERS = [{
  sourceId: 'measure-track-source',
  layer: {
    id: 'measure-track-layer', type: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 7, 'line-opacity': 0.45 },
  },
}, {
  sourceId: 'measure-line-source',
  layer: {
    id: 'measure-line-layer', type: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': PALETTE.mapMeasure, 'line-width': 2.5, 'line-dasharray': [2, 1.2] },
  },
}, {
  sourceId: 'measure-point-source',
  layer: {
    id: 'measure-point-layer', type: 'circle',
    paint: { 'circle-radius': 4.5, 'circle-color': PALETTE.white, 'circle-stroke-color': PALETTE.mapMeasure, 'circle-stroke-width': 2 },
  },
}]

/** Two clicks this close on screen [px] are one point (a double click's own clicks). */
const SAME_PX = 6

const lengthText = (num, m) => (m >= 1000 ? num(m / 1000, { digits: 3, unit: 'km' }) : num(m, { digits: m < 10 ? 3 : 2, unit: 'm' }))
const areaText = (num, a) => (a >= 1e5 ? num(a / 1e4, { digits: 3, unit: 'ha' }) : num(a, { digits: 1, unit: 'm²' }))
const lineFeature = (coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } })
const pointFeature = (coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } })
/** A track's line on the map, from its elements' display lines. */
const trackLine = (track) => (track.elements ?? []).flatMap(el => el.geometry?.coordinates ?? [])

/**
 * The map's measuring tool, opened by the ruler below the 3D button
 * (MapTools): open, it holds the map's clicks (measuring.js) and measures
 * either a path clicked point by point — its length, the piece last added and
 * the area it closes, in the project's plane — or the spacing of two tracks
 * clicked on the map, drawn over the first one's station; the pointer over
 * the drawing shows the distance on the map where it is.
 */
export default function MeasureCard({ onClose }) {
  const { t, fill, num } = useI18n()
  const mapRef = useMap()
  const project = useProject()
  const tracks = useMemo(() => loadTracks().filter(tr => tr.elements?.length), [project]) // eslint-disable-line react-hooks/exhaustive-deps
  const [mode, setMode] = useState('path')
  const [points, setPoints] = useState([])      // [lng, lat] clicked
  const [done, setDone] = useState(false)       // the path ended by a double click
  const [moving, setMoving] = useState(null)    // [lng, lat] under the pointer while the path goes on
  const [pair, setPair] = useState({ a: '', b: '' })
  const [cursor, setCursor] = useState(null)    // station of a under the drawing's pointer
  const preview = usePreview(LAYERS, { legend: false })
  const labels = useRef([])

  // The tool holds the clicks while it is open, and a double click ends a path instead of zooming.
  useEffect(() => {
    setMeasuring(true)
    const m = mapRef.current
    const zoom = m?.doubleClickZoom?.isEnabled?.()
    if (zoom) m.doubleClickZoom.disable()
    return () => {
      setMeasuring(false)
      if (zoom && mapIsLive(mapRef, m)) m.doubleClickZoom.enable()
    }
  }, [mapRef])

  // Escape: first what is measured goes, then the tool.
  const escRef = useRef(null)
  useEffect(() => {
    escRef.current = () => {
      if (mode === 'path' && points.length) { setPoints([]); setDone(false); return }
      if (mode === 'spacing' && (pair.a || pair.b)) { setPair({ a: '', b: '' }); return }
      onClose()
    }
  })
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      escRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const byId = useMemo(() => new Map(tracks.map(tr => [tr.id, tr])), [tracks])
  const ta = byId.get(pair.a) ?? null, tb = byId.get(pair.b) ?? null

  useMapEvents(true, {
    click: (e, m) => {
      const ll = [e.lngLat.lng, e.lngLat.lat]
      if (mode === 'spacing') {
        const hit = pickAt(m, e.point, { layers: [TRACKS_LAYER] })
        if (!hit?.trackId || !byId.has(hit.trackId)) return
        setPair(p => (!p.a || (p.a && p.b) ? { a: hit.trackId, b: '' } : hit.trackId === p.a ? p : { ...p, b: hit.trackId }))
        return
      }
      if (done) { setPoints([ll]); setDone(false); return }
      setPoints(list => {
        const last = list[list.length - 1]
        if (last) {
          const q = m.project(last)
          if (Math.hypot(q.x - e.point.x, q.y - e.point.y) < SAME_PX) return list
        }
        return [...list, ll]
      })
    },
    dblclick: (e) => {
      e.preventDefault?.()
      if (mode === 'path' && points.length > 1) { setDone(true); setMoving(null) }
    },
    mousemove: (e) => { if (mode === 'path' && !done && points.length) setMoving([e.lngLat.lng, e.lngLat.lat]) },
  }, { cursor: 'crosshair', measure: true })

  // The path in the project's plane (or the UTM zone of its first point, without tracks).
  const crs = useMemo(() => projectCrsOptions(tracks)[0]?.code ?? (points[0] ? epsgForLngLat(points[0]) : null), [tracks, points])
  const plane = useMemo(() => (crs ? points.map(ll => { const u = wgs84ToUTM(ll, crs); return [u.easting, u.northing] }) : []), [points, crs])
  const path = pathLength(plane)
  const area = closedArea(plane)
  const toPlane = (ll) => { const u = wgs84ToUTM(ll, crs); return [u.easting, u.northing] }
  const rubber = moving && plane.length && crs
    ? Math.hypot(toPlane(moving)[0] - plane[plane.length - 1][0], toPlane(moving)[1] - plane[plane.length - 1][1]) : null

  const samples = useMemo(() => (ta && tb ? trackSpacing(ta, tb) : null), [ta, tb])
  const summary = samples ? spacingSummary(samples) : null
  const hovered = samples && cursor != null ? spacingAt(samples, cursor) : null

  // What the map shows: the path with its points, or the two tracks and the distance under the pointer.
  useEffect(() => {
    const m = mapRef.current
    for (const l of labels.current) l.remove()
    labels.current = []
    if (!m) return
    const label = (ll, text, cls = '') => {
      const el = document.createElement('div')
      el.className = `map-measure-label${cls ? ` ${cls}` : ''}`
      el.textContent = text
      labels.current.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -8] }).setLngLat(ll).addTo(m))
    }
    if (mode === 'path') {
      preview.set('measure-track-source', null)
      const line = moving && !done ? [...points, moving] : points
      preview.set('measure-line-source', line.length > 1 ? lineFeature(line) : null)
      preview.set('measure-point-source', points.map(pointFeature))
      if (points.length > 1) label(points[points.length - 1], lengthText(num, path.total), 'map-measure-total')
      return
    }
    preview.set('measure-track-source', [
      ...(ta ? [lineFeature(trackLine(ta), { color: PALETTE.mapMeasure })] : []),
      ...(tb ? [lineFeature(trackLine(tb), { color: PALETTE.mapMeasureSecond })] : []),
    ])
    if (hovered?.offset != null) {
      const a = utmToWgs84(hovered.a[0], hovered.a[1], ta.epsg), b = utmToWgs84(hovered.b[0], hovered.b[1], ta.epsg)
      preview.set('measure-line-source', lineFeature([a, b]))
      preview.set('measure-point-source', [pointFeature(a), pointFeature(b)])
      label([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], num(Math.abs(hovered.offset), { digits: 3, unit: 'm' }), 'map-measure-total')
    } else {
      preview.set('measure-line-source', null)
      preview.set('measure-point-source', null)
    }
  }, [mapRef, preview, mode, points, moving, done, path.total, ta, tb, hovered, num])
  useEffect(() => () => { for (const l of labels.current) l.remove() }, [])

  const centreOn = (station) => {
    const at = samples && spacingAt(samples, station)
    if (!at || at.offset == null) return
    const mid = utmToWgs84((at.a[0] + at.b[0]) / 2, (at.a[1] + at.b[1]) / 2, ta.epsg)
    mapRef.current?.easeTo({ center: mid })
  }
  const trackName = (tr) => (tr ? trackLabel(tr) : '–')

  return (
    <div className={`map-tool-card map-measure${mode === 'spacing' && samples ? ' wide' : ''}`} role="dialog" aria-label={t('measure_title')}>
      <div className="map-tool-head">
        <strong>{t('measure_title')}</strong>
        <div className="map-measure-modes" role="tablist">
          {['path', 'spacing'].map(k => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? 'active' : ''}
              onClick={() => { setMode(k); setCursor(null) }}>{t(`measure_mode_${k}`)}</button>
          ))}
        </div>
        <button type="button" className="map-tool-close" aria-label={t('btn_close')} onClick={onClose}>✕</button>
      </div>
      {mode === 'path' ? (
        <>
          <p className="map-measure-hint">{t(points.length ? 'measure_path_more' : 'measure_path_start')}</p>
          {points.length > 0 && (
            <dl className="map-measure-values">
              <dt>{t('measure_total')}</dt><dd>{lengthText(num, path.total)}</dd>
              {path.pieces.length > 1 && <><dt>{t('measure_last')}</dt><dd>{lengthText(num, path.pieces[path.pieces.length - 1])}</dd></>}
              {rubber != null && <><dt>{t('measure_to_pointer')}</dt><dd>{lengthText(num, rubber)}</dd></>}
              {points.length > 2 && <><dt>{t('measure_area')}</dt><dd>{areaText(num, area)}</dd></>}
              <dt>{t('measure_points')}</dt><dd>{points.length}</dd>
            </dl>
          )}
          {crs && points.length > 0 && <p className="map-measure-note">{fill('measure_plane', { crs: crsName(crs) ?? `EPSG ${crs}` })}</p>}
          {points.length > 0 && (
            <div className="map-measure-actions">
              <button type="button" className="ui-btn ui-btn-small" onClick={() => setPoints(p => p.slice(0, -1))}>{t('measure_undo')}</button>
              <button type="button" className="ui-btn ui-btn-small" onClick={() => { setPoints([]); setDone(false) }}>{t('measure_clear')}</button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="map-measure-hint">{t(!pair.a ? 'measure_spacing_first' : !pair.b ? 'measure_spacing_second' : 'measure_spacing_hover')}</p>
          <div className="map-measure-pair">
            {[['a', PALETTE.mapMeasure, 'measure_track_first'], ['b', PALETTE.mapMeasureSecond, 'measure_track_second']].map(([k, color, key]) => (
              <label key={k}>
                <span className="map-measure-swatch" style={{ background: color }} />
                <span>{t(key)}</span>
                <select value={pair[k]} onChange={e => setPair(p => ({ ...p, [k]: e.target.value }))}>
                  <option value="">{t('measure_choose_track')}</option>
                  {tracks.map(tr => <option key={tr.id} value={tr.id} disabled={tr.id === pair[k === 'a' ? 'b' : 'a']}>{trackName(tr)}</option>)}
                </select>
              </label>
            ))}
            {pair.a && pair.b && (
              <button type="button" className="ui-btn ui-btn-small" onClick={() => setPair(p => ({ a: p.b, b: p.a }))}>{t('measure_swap')}</button>
            )}
          </div>
          {samples && !summary && <p className="map-measure-note">{fill('measure_spacing_apart', { m: 100 })}</p>}
          {summary && (
            <>
              <dl className="map-measure-values">
                <dt>{t('measure_spacing_min')}</dt><dd>{num(summary.min, { digits: 3, unit: 'm' })}</dd>
                <dt>{t('measure_spacing_max')}</dt><dd>{num(summary.max, { digits: 3, unit: 'm' })}</dd>
                <dt>{t('measure_spacing_mean')}</dt><dd>{num(summary.mean, { digits: 3, unit: 'm' })}</dd>
              </dl>
              <SpacingChart samples={samples} cursor={cursor} onCursor={setCursor} onPick={centreOn} />
              <p className="map-measure-note">{fill('measure_spacing_note', { track: trackName(ta) })}</p>
            </>
          )}
        </>
      )}
    </div>
  )
}
