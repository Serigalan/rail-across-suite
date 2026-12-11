import { useEffect, useState } from 'react'
import { saveRoad } from '../../../storage'
import {
  wgs84ToUTM, toWgs, projectOnBearingUtm, endPointStraightUtm, endPointCurvedUtm, arcCoordsFromRadiusUtm,
  computeClothoidUtm, SAGITTA_ELEMENT,
} from '@rail-across/core/geometry'
import { trackEndAnchor } from '@rail-across/core/track'
import { buildConnectCurved, buildConnectStraight } from '@rail-across/core/commands'
import { roadOf } from '@rail-across/core/road'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import useDrawPreview from '../../../map/useDrawPreview'
import useMapEvents from '../../../map/useMapEvents'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

const round = (x, d = 1000) => Math.round(x * d) / d

/**
 * A road axis continued from its end (decision 0027) — by a straight
 * (`arc` false, "Gerade verbinden") or an arc ("Bogen verbinden"), a
 * transition in front of it optional, as the Layout-Tool continues a track:
 * the road is picked, the cursor sets the length (and the radius), a click
 * fixes it, the numbers can be typed after. Its gradient stays as it was.
 */
export default function RoadConnectForm({ arc, onDone }) {
  const { t, fill } = useI18n()
  const draw = useDrawPreview()
  const [road, setRoad] = useState(null)
  const [anchor, setAnchor] = useState(null)   // { endUtm, endWgs, bearing, lastEl }
  const [placing, setPlacing] = useState(false)
  const [length, setLength] = useState('')
  const [radius, setRadius] = useState('')
  const [transition, setTransition] = useState(false)
  const [transitionType, setTransitionType] = useState('clothoid')
  const [transitionLength, setTransitionLength] = useState('30')

  const fromRadius = anchor?.lastEl?.radius ?? null
  // A transition needs a curvature to change: out of an arc, or into the new one.
  const canTransition = arc ? true : fromRadius != null
  const tLen = transition && canTransition ? Number(transitionLength) : 0

  useRoadPick({
    active: !road,
    onPick: ({ road: r }) => {
      const a = trackEndAnchor(r)
      if (!a?.endUtm) return
      setRoad(r); setAnchor(a); setPlacing(true)
      draw.markers([a.endWgs])
    },
  })
  useRoadSelected(road ? { trackId: road.id, elementIndex: road.elements.length - 1 } : null)

  // Where the new element begins: the road's end, or the end of the transition in front of it.
  const start = (r2) => {
    if (!(tLen > 0)) return { utm: anchor.endUtm, bearing: anchor.bearing, coords: [toWgs(anchor.endUtm)] }
    const cl = computeClothoidUtm(anchor.endUtm, anchor.bearing, tLen, fromRadius, arc ? r2 : null, SAGITTA_ELEMENT, transitionType)
    return { utm: cl.endUtm, bearing: cl.endBearing, coords: cl.coords }
  }

  const shape = (l, r) => {
    if (!anchor || !(l > 0) || (arc && !r)) return null
    const s = start(r)
    if (!arc) {
      const end = endPointStraightUtm(s.utm, s.bearing, l)
      return { coords: [...s.coords, toWgs(end)], end }
    }
    const end = endPointCurvedUtm(s.utm, s.bearing, l, r)
    const c = arcCoordsFromRadiusUtm(s.utm, end, r)
    return c ? { coords: [...s.coords, ...c.slice(1)], end } : null
  }

  useMapEvents(placing && !!anchor, {
    mousemove: (e) => {
      const s = start(Number(radius) || null)
      const mouse = wgs84ToUTM([e.lngLat.lng, e.lngLat.lat], anchor.endUtm.zone)
      const { along, perp } = projectOnBearingUtm(s.utm, mouse, s.bearing)
      if (along <= 1) return
      if (!arc) { setLength(String(round(along))); return }
      if (Math.abs(perp) < 1e-6) return
      const r = (along * along + perp * perp) / (2 * perp)
      // The arc's length from its chord and radius.
      const chord = Math.hypot(along, perp)
      const l = 2 * Math.abs(r) * Math.asin(Math.min(1, chord / (2 * Math.abs(r))))
      setRadius(String(round(r))); setLength(String(round(l)))
    },
    click: () => setPlacing(false),
  }, { cursor: 'crosshair' })

  const l = Number(length), r = Number(radius)
  const built = shape(l, r)
  useEffect(() => {
    if (!built) return
    draw.line(built.coords, arc ? `R = ${Math.round(Math.abs(r))} m | L = ${round(l, 100)} m` : `L = ${round(l, 100)} m`)
    draw.markers([anchor.endWgs, toWgs(built.end)])
  })

  const commit = () => {
    const tr = tLen > 0 ? { length: tLen, type: transitionType, fromRadius } : null
    const s = { utm: anchor.endUtm, bearing: anchor.bearing }
    const added = arc
      ? buildConnectCurved({ start: s.utm, bearing: s.bearing, arcLength: l, signedR: r, cant: 0, transition: tr })
      : buildConnectStraight({ start: s.utm, bearing: s.bearing, length: l, transition: tr })
    saveRoad(roadOf({ ...road, elements: [...road.elements, ...added] }, road))
    draw.clear()
    onDone?.()
  }

  return (
    <>
      {!road && <p className="selecting-hint">{t('road_pick_end')}</p>}
      {road && (
        <FormSection title={fill('road_continued', { road: roadName(road) })}>
          {placing && <p className="selecting-hint">{t(arc ? 'road_place_arc' : 'road_place_straight')}</p>}
          {arc && (
            <div className="form-field">
              <label>{splitUnit(t('field_radius')).text}</label>
              <NumberInput step="1" value={radius} unit="m" onChange={e => setRadius(e.target.value)} />
            </div>
          )}
          <div className="form-field">
            <label>{splitUnit(t('field_length')).text}</label>
            <NumberInput step="0.001" value={length} unit="m" onChange={e => setLength(e.target.value)} />
          </div>
          {canTransition && (
            <>
              <label className="transition-curve-row">
                <input type="checkbox" checked={transition} onChange={e => setTransition(e.target.checked)} />
                <span>{t('road_transition')}</span>
              </label>
              {transition && (
                <>
                  <div className="form-field">
                    <label>{t('road_transition_type')}</label>
                    <select className="settings-select" value={transitionType} onChange={e => setTransitionType(e.target.value)}>
                      <option value="clothoid">{t('road_transition_clothoid')}</option>
                      <option value="bloss">{t('road_transition_bloss')}</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>{splitUnit(t('road_transition_length')).text}</label>
                    <NumberInput step="0.01" value={transitionLength} unit="m" onChange={e => setTransitionLength(e.target.value)} />
                  </div>
                </>
              )}
            </>
          )}
        </FormSection>
      )}
      <CommitBar onCommit={commit} onCancel={() => { draw.clear(); onDone?.() }} disabled={!built || placing} />
    </>
  )
}
