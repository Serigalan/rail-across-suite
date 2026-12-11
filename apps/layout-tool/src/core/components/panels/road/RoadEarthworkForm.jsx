import { useEffect, useMemo, useState } from 'react'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { bridgeDesign, bridgeGap, earthwork, ROAD_DEFAULTS, roadLength, terrainRequest } from '@rail-across/core/road'
import { loadRoadBridges, loadTracks } from '../../../storage'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import usePreview from '../../../map/usePreview'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import RoadSectionChart from '../../chart/RoadSectionChart'
import { PALETTE } from '../../../styles/palette'
import { groundAt } from './roadTerrain'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

const STRIPS = 'road-earthwork-strips-source'
const TOES = 'road-earthwork-toes-source'
const LAYERS = [
  { sourceId: STRIPS, layer: { id: 'road-earthwork-strips', type: 'fill', paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.45 } } },
  { sourceId: TOES, layer: { id: 'road-earthwork-toes', type: 'line', paint: { 'line-color': PALETTE.earthworkToe, 'line-width': 1.5 } } },
]

/** The earthwork as a CSV list (semicolons, decimal comma): a row per section and the sums. */
function csvOf(road, w) {
  const n = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d).replace('.', ',') : '')
  const rows = [['Station [m]', 'Gradiente [m]', 'Abtrag [m²]', 'Auftrag [m²]', 'Böschung links [m]', 'Böschung rechts [m]']]
  for (const s of w.sections) rows.push([n(s.station), n(s.z, 3), n(s.cut), n(s.fill), n(s.left.offset), n(s.right.offset)])
  rows.push([], ['Abtrag [m³]', n(w.cut, 1)], ['Auftrag [m³]', n(w.fill, 1)])
  return `\uFEFF${rows.map(r => r.join(';')).join('\r\n')}\r\n`
}

/**
 * The earthwork of a road against the ground (decision 0027) — "Erdbauwerk
 * berechnen": the ground's heights fetched across the axis every few metres
 * from the terrain source chosen, the formation at the gradient's height with
 * its slopes at 1:n down or up to the ground, the areas of cut and fill per
 * section and the volumes by the average of the end areas. Shown on the map
 * as the strips the slopes cover; one section at a time across; the list
 * as CSV.
 */
export default function RoadEarthworkForm({ road: given, onShowGradient }) {
  const { t, fill, num } = useI18n()
  const [road, setRoad] = useState(given ?? null)
  const [opts, setOpts] = useState({ every: ROAD_DEFAULTS.every, step: ROAD_DEFAULTS.step, reach: ROAD_DEFAULTS.reach })
  const [state, setState] = useState(null)   // { busy } | { result } | { error }
  const [at, setAt] = useState(0)
  const preview = usePreview(LAYERS, { legend: false })

  useRoadPick({ active: !road, hover: 'track', onPick: ({ road: r }) => { setRoad(r); setState(null) } })
  useRoadSelected(road ? { trackId: road.id } : null)

  const hasGradient = (road?.heights?.length ?? 0) >= 2
  const result = state?.result ?? null

  const run = async () => {
    setState({ busy: true })
    try {
      // Where the road runs over a bridge there is no earthwork.
      const tracks = loadTracks()
      const gaps = loadRoadBridges().filter(b => b.roadId === road.id)
        .map(b => bridgeDesign(b, road, tracks)).filter(d => !d.error).map(bridgeGap).filter(Boolean)
      const o = { every: Number(opts.every), step: Number(opts.step), reach: Number(opts.reach), gaps }
      const req = terrainRequest(road, o)
      const flat = req.sections.flatMap(s => s.points)
      const zs = await groundAt(flat, road.epsg)
      let k = 0
      const terrain = req.sections.map(s => s.points.map(() => zs[k++] ?? null))
      setState({ result: { ...earthwork(road, terrain, o), bridges: gaps.length } })
      setAt(0)
    } catch (err) {
      setState({ error: err?.message ?? String(err) })
    }
  }

  useEffect(() => {
    if (!result || !road) { preview.clear(); return }
    const wgs = ([e, n]) => utmToWgs84(e, n, road.epsg)
    preview.set(STRIPS, result.strips.map(s => ({
      type: 'Feature', properties: { colour: s.kind === 'cut' ? PALETTE.earthworkCut : PALETTE.earthworkFill },
      geometry: { type: 'Polygon', coordinates: [[...s.ring.map(wgs), wgs(s.ring[0])]] },
    })))
    const toe = (side) => result.sections.map(s => s[side].point).filter(Boolean).map(wgs)
    preview.set(TOES, ['left', 'right'].map(side => toe(side)).filter(c => c.length >= 2)
      .map(coordinates => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } })))
  }, [result, road, preview])

  const section = result?.sections?.[Math.min(at, (result?.sections?.length ?? 1) - 1)] ?? null
  const download = useMemo(() => (result ? URL.createObjectURL(new Blob([csvOf(road, result)], { type: 'text/csv;charset=utf-8' })) : null), [result, road])
  useEffect(() => () => { if (download) URL.revokeObjectURL(download) }, [download])

  if (!road) return <p className="selecting-hint">{t('road_pick_road')}</p>

  const option = (key, labelKey, step) => (
    <div className="form-field">
      <label>{splitUnit(t(labelKey)).text}</label>
      <NumberInput step={step} min="0" value={opts[key]} unit="m" onChange={e => { setOpts(prev => ({ ...prev, [key]: e.target.value })); setState(null) }} />
    </div>
  )
  const m3 = (x) => `${num(x, { digits: 0 })} m³`
  return (
    <>
      <FormSection title={fill('road_earthwork_of', { road: roadName(road), length: num(roadLength(road), { digits: 1 }) })}>
        {!hasGradient && (
          <>
            <p className="msg-error">{t('road_earthwork_no_gradient')}</p>
            {onShowGradient && <button className="ui-btn ui-btn-block" onClick={() => onShowGradient(road)}>{t('road_tool_gradient')}</button>}
          </>
        )}
        {option('every', 'road_every', 1)}
        {option('step', 'road_step', 0.5)}
        {option('reach', 'road_reach', 5)}
        <button className="ui-btn ui-btn-primary ui-btn-block mt-8" onClick={run} disabled={!hasGradient || state?.busy}>
          {t(state?.busy ? 'road_ground_loading' : 'road_earthwork_run')}
        </button>
        {state?.error && <p className="msg-error">{fill('road_earthwork_failed', { error: state.error })}</p>}
      </FormSection>
      {result && (
        <FormSection title={t('road_earthwork_result')}>
          <table className="road-table">
            <tbody>
              <tr><th className="road-cut">{t('road_cut')}</th><td>{m3(result.cut)}</td></tr>
              <tr><th className="road-fill">{t('road_fill')}</th><td>{m3(result.fill)}</td></tr>
              <tr><th>{t(result.cut >= result.fill ? 'road_surplus' : 'road_shortfall')}</th><td>{m3(Math.abs(result.cut - result.fill))}</td></tr>
            </tbody>
          </table>
          {result.missing.length > 0 && (
            <p className="msg-hint">{fill('road_earthwork_missing', {
              n: result.missing.length,
              gradient: result.missing.filter(m => m.reason === 'gradient').length,
              ground: result.missing.filter(m => m.reason === 'ground').length,
            })}</p>
          )}
          {result.bridges > 0 && <p className="msg-hint">{fill('road_earthwork_bridges', { n: result.bridges })}</p>}
          {result.unreached > 0 && <p className="msg-hint">{fill('road_earthwork_unreached', { n: result.unreached })}</p>}
          {section && (
            <>
              <div className="form-field">
                <label>{fill('road_section_at', { station: num(section.station, { digits: 1 }) })}</label>
                <input type="range" min={0} max={result.sections.length - 1} value={at} onChange={e => setAt(Number(e.target.value))} />
              </div>
              <RoadSectionChart section={section} />
              <p className="msg-info">
                {fill('road_section_areas', { cut: num(section.cut, { digits: 2 }), fill: num(section.fill, { digits: 2 }), z: num(section.z, { digits: 2 }) })}
              </p>
            </>
          )}
          {download && <a className="ui-btn ui-btn-block" href={download} download={`${roadName(road)}-erdmassen.csv`}>{t('road_earthwork_csv')}</a>}
        </FormSection>
      )}
    </>
  )
}
