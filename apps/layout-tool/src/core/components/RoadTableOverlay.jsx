import { useEffect, useRef, useState } from 'react'
import { drafted, replaceRoads as replaceRoadsKept } from '../storage'
import { useRoads } from '../hooks/useStore'
import { planElementChange, planIntermediateChange, tableParts, tableRoles, tableRows, withRole } from '@rail-across/core/commands'
import { mergeChain } from '@rail-across/core/track'
import { crsLabel } from '@rail-across/core/geometry'
import { useI18n } from '../locales/i18nContext'
import { useMap } from '../map/MapContext'
import { useOverlayHeight } from './chart/useChartViewport'
import CloseButton from './form/CloseButton'
import { EditCell, TextCell } from './trackTable/cells'
import { RoleCell } from './trackTable/TrackTableRow'
import { degText, isTransition, lengthText, lockNote, radiusText, typeLabel } from './trackTable/rowText'
import { useRoadSelected } from './panels/road/roadPick'

// Edited in place: not committed until Committen at the panel's foot (decision 0017).
const replaceRoads = drafted(replaceRoadsKept)

// Fields that reshape the element geometry (and what follows it).
const GEOM_KEYS = new Set(['length', 'bearing', 'radius'])
const NO_SWITCHES = []

/**
 * The element table of a road axis (decision 0027), as a track's
 * (TrackTableOverlay) and on the same commands: every element with its
 * station, type, role (Fest-, Folge-, Zwischenelement, Entscheidung 375),
 * bearings, length and radius; what its role lets be typed is typed here and
 * reaches what follows it. A road carries no speed, no cant and no rule of
 * the railway, so those columns are not there. What is typed is written at
 * once and waits for Committen at the panel's foot, as the gradient does.
 * The active row's element is drawn on the map; a click on the road's
 * element on the map picks its row (`row`, counted by `asked`).
 */
export default function RoadTableOverlay({ roadId, row = null, asked = 0, onClose }) {
  const { t, fill, language } = useI18n()
  const map = useMap()
  const roads = useRoads()
  const road = roads.find(r => r.id === roadId) ?? null
  const [activeRow, setActiveRow] = useState(row ?? 0)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const scrollRef = useRef(null)
  const overlay = useOverlayHeight(scrollRef, { min: 140 })

  // A road picked anew, or a row picked on the map, starts there.
  const askedKey = `${roadId}|${row}|${asked}`
  const [seenAsk, setSeenAsk] = useState(askedKey)
  // The row picked on the map is under the cursor already: the map is not moved to it.
  const [pickedOnMap, setPickedOnMap] = useState(row)
  if (seenAsk !== askedKey) {
    setSeenAsk(askedKey)
    setActiveRow(row ?? 0)
    setError(null)
    setNotice(null)
    setPickedOnMap(row)
  }
  const choose = (i) => { setPickedOnMap(null); setActiveRow(i) }

  const { parts } = road ? tableParts({ trackId: roadId, route: null }, roads, NO_SWITCHES) : { parts: [] }
  const { elements, rows, stations, length } = road ? tableRows(parts, roads) : { elements: [], rows: [], stations: [], length: 0 }
  const roles = road ? tableRoles(rows, roads) : []
  const activeIndex = rows[activeRow]?.index ?? null
  useRoadSelected(road && activeIndex != null ? { trackId: roadId, elementIndex: activeIndex } : null)

  // The active element framed, the overlay's half of the map left free below it — unless it was picked on the map.
  useEffect(() => {
    const m = map?.current
    if (!m || activeIndex == null || pickedOnMap === activeRow) return
    const coords = road?.elements?.[activeIndex]?.geometry?.coordinates
    if (!coords?.length) return
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity
    for (const [lng, lat] of coords) {
      west = Math.min(west, lng); east = Math.max(east, lng)
      south = Math.min(south, lat); north = Math.max(north, lat)
    }
    const canvas = m.getCanvas()
    const bottom = Math.min(Math.round(canvas.clientHeight / 2) + 40, Math.max(0, canvas.clientHeight - 140))
    const side = Math.min(60, Math.max(0, Math.floor(canvas.clientWidth / 2) - 40))
    m.fitBounds([[west, south], [east, north]], { padding: { top: Math.min(60, bottom), bottom, left: side, right: side }, maxZoom: 18, duration: 400 })
  }, [map, roadId, activeRow, activeIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  // The row picked on the map scrolled into view.
  useEffect(() => {
    scrollRef.current?.querySelector(`tbody tr[data-row="${activeRow}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeRow, askedKey])

  if (!road) return null

  // The roads a change touched written back, as one step.
  const write = (next, ids) => {
    const touched = new Set(ids)
    replaceRoads([], next.filter(r => touched.has(r.id)))
  }

  function commit(i, key, raw) {
    const at = rows[i]
    if (!at) return
    const isEmpty = raw === '' || raw == null
    setNotice(null)
    if (key === 'role') {
      const r = withRole(road.elements ?? [], at.index, raw)
      setError(r.error ?? null)
      if (!r.error) write([{ ...road, elements: r.elements }], [roadId])
      return
    }
    if (!GEOM_KEYS.has(key)) return
    const role = roles[i]
    if (!role?.[key]) return
    let value
    if (key === 'radius') {
      value = isEmpty ? null : Number(raw)            // cleared radius → straight
      if (value != null && (!Number.isFinite(value) || value === 0)) return
    } else {
      if (isEmpty) return
      value = Number(raw)
      if (!Number.isFinite(value) || (key === 'length' && value <= 0)) return
    }
    const plan = role.role === 'intermediate'
      ? planIntermediateChange(roads, roadId, at.index, value)
      : planElementChange(roads, NO_SWITCHES, roadId, at.index, { [key]: value })
    if (plan.error) { setError(plan.error); return }
    setError(null)
    write(plan.tracks, plan.touchedTrackIds ?? [roadId])
  }

  // Consecutive elements alike in type and radius made one (Entscheidung 378); nothing moves.
  function merge() {
    setError(null)
    const m = mergeChain(road.elements ?? [], road.epsg, { equal: true })
    if (!m?.mergedFrom) { setNotice(t('table_merge_none')); return }
    write([{ ...road, elements: m.elements }], [roadId])
    setActiveRow(r => Math.min(r, Math.max(0, rows.length - 1 - (m.mergedFrom - m.mergedInto))))
    setNotice(fill('table_merge_done', { from: String(m.mergedFrom), into: String(m.mergedInto) }))
  }

  return (
    <div className="track-table-overlay" style={overlay.style}>
      <div className="profile-resize" onPointerDown={overlay.onResizeStart} />
      <div className="track-table-header">
        <span className="track-table-title">
          {fill('road_table_title', { road: road.name || road.id.slice(0, 8) })}
          <span className="track-table-subtitle">{lengthText(length, language)} m</span>
        </span>
        <div className="row-wide">
          <button className="track-table-vmax-btn" onClick={merge} title={t('table_merge_hint')}>{t('table_merge')}</button>
          {error && <span className="track-table-reach-error">{t(error)}</span>}
          {!error && notice && <span className="track-table-reach">{notice}</span>}
          {!error && !notice && <span className="track-table-reach">{t('road_table_hint')}</span>}
          <CloseButton onClick={onClose} />
        </div>
      </div>
      <div className="track-table-scroll" ref={scrollRef}>
        <table className="track-table">
          <thead>
            <tr>
              <th>#</th>
              <th title={t('table_station_hint')}>{t('table_station')} (m)</th>
              <th>{t('table_type')}</th>
              <th title={t('table_role_hint')}>{t('table_role')}</th>
              <th>{t('table_bearing')} (°)</th>
              <th>{t('table_end_bearing')} (°)</th>
              <th>{t('table_length')} (m)</th>
              <th>{t('table_radius')} (m)</th>
              <th title={t('table_crs_hint')}>{t('table_crs')}</th>
            </tr>
          </thead>
          <tbody key={roadId}>
            {elements.map((el, i) => {
              const role = roles[i]
              const edit = (key) => (raw) => commit(i, key, raw)
              return (
                <tr key={i} data-row={i} className={i === activeRow ? 'track-table-row-active' : undefined}
                  onClick={() => choose(i)} onFocus={() => { if (i !== activeRow) choose(i) }}>
                  <td>{i + 1}</td>
                  <td><TextCell value={lengthText(stations[i]?.start, language)} /></td>
                  <td><TextCell value={typeLabel(t, el)} wide /></td>
                  <RoleCell el={el} role={role} onChange={edit('role')} />
                  <td><TextCell value={degText(el.bearing, language)} /></td>
                  <td><TextCell value={degText(el.endBearing, language)} /></td>
                  <td title={lockNote(t, fill, role, 'length')}>
                    {role?.length
                      ? <EditCell value={el.length} onCommit={edit('length')} digits={3} />
                      : <TextCell value={lengthText(el.length, language)} />}
                  </td>
                  <td title={lockNote(t, fill, role, 'radius')}>
                    {isTransition(el)
                      ? <TextCell value={radiusText(el, language)} className="track-table-input-radius" />
                      : role?.radius
                        ? <EditCell value={el.radius} onCommit={edit('radius')} digits={3} placeholder="∞" className="track-table-input-radius" />
                        : <TextCell value={el.radius ? lengthText(el.radius, language) : '–'} className="track-table-input-radius" />}
                  </td>
                  <td title={crsLabel(road.epsg)}><TextCell value={road.epsg ?? '–'} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
