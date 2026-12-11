import { useEffect, useRef, useState } from 'react'
import { useDrag, useElementSize } from './useChartViewport'
import { clamp, niceStep, ticks } from '../../utils/common'
import { useI18n } from '../../locales/i18nContext'
import { PALETTE } from '../../styles/palette'
import { CRITERION_DIGITS, trackName } from '../panels/ride/rideLabels'
import { compareRuns, limitRuns, panelsFor, switchZonesIn } from '../../utils/ride'

const MARGIN = { left: 56, right: 12, top: 30, bottom: 26 }
/** The closest the diagrams zoom in [px per m]. */
const K_MAX = 200
const PANEL = { title: 18, plot: 84, gap: 10 }
const COLORS = {
  track: PALETTE.textStrong, coach: PALETTE.rideCoach, fast: PALETTE.rideFast, slow: PALETTE.rideSlow, rigid: PALETTE.muted, wheelbase: PALETTE.rideWheelbase, pivots: PALETTE.rideSlow,
  model: PALETTE.rideCoach, point: PALETTE.rideWheelbase, rulePoint: PALETTE.rideRule, modelDashed: PALETTE.rideCoach,
}
/** Thin lines, and the dashed ones. */
const THIN = new Set(['rigid', 'point', 'modelDashed'])
const DASHED = new Set(['rigid', 'modelDashed'])
const SHADE = { faster: PALETTE.rideFaster, slower: PALETTE.rideSlower }


/** The index of the first x at or after `s`. */
function indexAt(xs, s) {
  let a = 0, b = xs.length - 1
  while (a < b) {
    const m = (a + b) >> 1
    if (xs[m] < s) a = m + 1
    else b = m
  }
  return a
}

/** A polyline through the values of `ys` from i0 to i1, broken where one is null. */
function path(xs, ys, i0, i1, X, Y) {
  let d = ''
  let pen = false
  for (let i = i0; i <= i1; i++) {
    const y = ys[i]
    if (y == null || !Number.isFinite(y)) { pen = false; continue }
    d += `${pen ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(y).toFixed(1)}`
    pen = true
  }
  return d
}

/** The panels' total height for `n` panels. */
const chartsHeight = (n) => MARGIN.top + n * (PANEL.title + PANEL.plot + PANEL.gap) + MARGIN.bottom

/**
 * The diagrams of one way (Prüfen › Physikalische Kennwerte): the speeds and
 * every figure over the way, under each other on one axis — the route's
 * stations from its start —, the limits dashed, the stretches that pass
 * them tinted red, those without a design speed hatched, the tracks' joints
 * and names along the top. The wheel scrolls the overlay up and down,
 * sideways (or with Shift) along the way, with Ctrl it zooms at the pointer;
 * the slider zooms about the middle, the scrollbar under the drawing and a
 * drag pan, a double click shows the whole way. The pointer reads every curve at once and tells the
 * way station under it (`onCursor`, for the map), a click on a red stretch
 * picks its finding (`onPickFinding`).
 */
export default function RideCharts({ answer, route, tracksById, focus, panels, svgRef, onView, onCursor, onPickFinding }) {
  const { t, num } = useI18n()
  const boxRef = useRef(null)
  const size = useElementSize(boxRef)
  const [view, setView] = useState(null)       // { key, x0, k }
  const [cursor, setCursor] = useState(null)   // way station [m]
  const series = answer.series
  const xs = series.x
  const length = answer.length
  const shownPanels = panelsFor(answer).filter(p => panels.includes(p.id))
  const W = size?.w ?? 600
  const plotW = Math.max(10, W - MARGIN.left - MARGIN.right)
  const H = chartsHeight(shownPanels.length)

  // The view: the stretch of a finding with some room around it, else the whole way.
  const fitKey = `${route.index}|${focus?.key ?? ''}|${plotW > 10 ? 1 : 0}`
  const fitted = (() => {
    if (focus && focus.from != null) {
      const pad = Math.max(150, (focus.to - focus.from) * 1.5)
      const a = clamp(focus.from - pad, 0, length), b = clamp(focus.to + pad, 0, length)
      return { key: fitKey, x0: a, k: plotW / Math.max(b - a, 1) }
    }
    return { key: fitKey, x0: 0, k: plotW / Math.max(length, 1) }
  })()
  const v = view?.key === fitKey ? view : fitted
  const X = (s) => MARGIN.left + (s - v.x0) * v.k
  const sAt = (px) => v.x0 + (px - MARGIN.left) / v.k
  const s0 = Math.max(0, v.x0), s1 = Math.min(length, v.x0 + plotW / v.k)
  // the stretch in view, for the export to offer
  useEffect(() => { onView?.([s0, s1]) }, [onView, s0, s1])

  // the view kept within the way: no closer than K_MAX, no wider than the whole of it
  const kFit = plotW / Math.max(length, 1)
  const kMax = Math.max(K_MAX, kFit)
  const limitView = (k, x0) => {
    const kk = clamp(k, kFit, kMax)
    const span = plotW / kk
    return { key: fitKey, k: kk, x0: span >= length ? 0 : clamp(x0, 0, length - span) }
  }
  const zoomAbout = (k, px) => {
    const kk = clamp(k, kFit, kMax)
    setView(limitView(kk, sAt(px) - (px - MARGIN.left) / kk))
  }
  // The wheel over the drawing: with Ctrl it zooms at the pointer, sideways
  // or with Shift it pans along the way; else it is the overlay's, which
  // scrolls up and down.
  const live = useRef(null)
  useEffect(() => { live.current = { v, zoomAbout, limitView } })
  useEffect(() => {
    const el = svgRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      if (!live.current) return
      const { v: now, zoomAbout: zoom, limitView: limit } = live.current
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        zoom(now.k * Math.exp(-e.deltaY * 0.0015), e.clientX - el.getBoundingClientRect().left)
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        setView(limit(now.k, now.x0 + d / now.k))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [svgRef, size])
  // the slider: zoom on a logarithmic scale from the whole way to the closest, about the middle in view
  const zoomSteps = 1000
  const zoomValue = kMax > kFit ? Math.round(zoomSteps * Math.log(v.k / kFit) / Math.log(kMax / kFit)) : 0
  const onZoomSlider = (e) => {
    const k = kFit * (kMax / kFit) ** (Number(e.target.value) / zoomSteps)
    const middle = v.x0 + plotW / (2 * v.k)
    setView(limitView(k, middle - plotW / (2 * k)))
  }
  // the scrollbar under the drawing: as wide as the way at this zoom
  const scrollRef = useRef(null)
  const contentW = Math.min(length * v.k, 3e7)
  useEffect(() => {
    const el = scrollRef.current
    if (el && Math.abs(el.scrollLeft - v.x0 * v.k) > 1) el.scrollLeft = v.x0 * v.k
  }, [v.x0, v.k, size])
  const onScrollBar = (e) => {
    const x0 = e.currentTarget.scrollLeft / v.k
    if (Math.abs(x0 - v.x0) * v.k > 1) setView(limitView(v.k, x0))
  }
  const drag = useDrag({
    // a press on a red stretch: its finding, picked where the pointer is let go without moving
    onStart: (e) => ({ view: v, finding: e.target?.dataset?.finding ?? null }),
    onMove: (e, start, { dx }) => setView(limitView(start.view.k, start.view.x0 - dx / start.view.k)),
    onEnd: (start, moved) => {
      if (!moved && start.finding != null) onPickFinding?.((answer.findings ?? [])[Number(start.finding)])
    },
  })
  const point = (s) => {
    setCursor(s)
    onCursor?.(s)
  }
  const onPointerMove = (e) => {
    drag.handlers.onPointerMove(e)
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const s = sAt(e.clientX - rect.left)
    point(s >= 0 && s <= length ? s : null)
  }

  const i0 = Math.max(0, indexAt(xs, s0) - 1)
  const i1 = Math.min(xs.length - 1, indexAt(xs, s1) + 1)
  const ci = cursor == null ? null : Math.min(xs.length - 1, indexAt(xs, cursor))
  const sTicks = ticks(s0, s1, niceStep(70, v.k))
  const findings = answer.findings ?? []
  const unchecked = answer.unchecked ?? []
  const offsets = answer.offsets ?? []

  const panelsSvg = shownPanels.map((p, n) => {
    const top = MARGIN.top + n * (PANEL.title + PANEL.plot + PANEL.gap) + PANEL.title
    const bottom = top + PANEL.plot
    const vals = p.lines.flatMap(([key]) => (series[key] ?? []).slice(i0, i1 + 1)).filter(y => y != null && Number.isFinite(y))
    const runs = limitRuns(p, answer, 0, length)
    const lims = runs.map(r => r.value)
    const zones = p.switchLimits ? switchZonesIn(answer, 0, length) : []
    let lo = Math.min(0, ...vals, ...lims), hi = Math.max(0, ...vals, ...lims)
    if (p.positive) lo = 0
    if (hi - lo < 1e-9) hi = lo + 1
    const pad = (hi - lo) * 0.08
    lo -= p.positive ? 0 : pad
    hi += pad
    const Y = (y) => bottom - (y - lo) / (hi - lo) * (bottom - top)
    const step = niceStep(22, (bottom - top) / (hi - lo))
    const yTicks = ticks(lo, hi, step)
    const decimals = step < 1 ? (step < 0.1 ? (step < 0.01 ? 3 : 2) : 1) : 0
    const tints = findings.map((f, i) => ({ f, i })).filter(({ f }) => p.criteria.includes(f.criterion))
    const readout = ci == null ? null : p.lines.map(([key, name]) => {
      const y = series[key]?.[ci]
      return y == null ? null : `${t(`ride_l_${name}`)} ${num(y, { digits: p.digits ?? CRITERION_DIGITS[p.criteria[0]] ?? 2 })}`
    }).filter(Boolean).join(' · ')
    return (
      <g key={p.id}>
        <text x={MARGIN.left} y={top - 5} className="ride-chart-title">
          {t(`ride_p_${p.id}`)} [{p.unit}]
          {p.lines.length > 1 && p.lines.map(([, name]) => (
            <tspan key={name} fill={COLORS[name]} dx="10">— {t(`ride_l_${name}`)}</tspan>
          ))}
          {zones.length > 0 && <tspan fill={PALETTE.textSoft} dx="10">{t('ride_switch_zone')}</tspan>}
          {p.compare && <>
            <tspan fill={PALETTE.rideFaster} dx="10">■ {t('ride_faster')}</tspan>
            <tspan fill={PALETTE.rideSlower} dx="10">■ {t('ride_slower')}</tspan>
          </>}
        </text>
        {readout && <text x={W - MARGIN.right} y={top - 5} textAnchor="end" className="ride-chart-readout">{readout}</text>}
        <rect x={MARGIN.left} y={top} width={plotW} height={bottom - top} fill={PALETTE.white} stroke={PALETTE.gridLine} />
        <clipPath id={`ride-clip-${p.id}`}><rect x={MARGIN.left} y={top} width={plotW} height={bottom - top} /></clipPath>
        <g clipPath={`url(#ride-clip-${p.id})`}>
          {focus && focus.from != null && <rect x={X(focus.from)} y={top} width={Math.max(1, X(focus.to) - X(focus.from))} height={bottom - top} fill={PALETTE.rideFocus} />}
          {p.compare && compareRuns(xs.slice(i0, i1 + 1), series[p.compare[0]]?.slice(i0, i1 + 1), series[p.compare[1]]?.slice(i0, i1 + 1)).map((c, k) => (
            <rect key={`c${k}`} x={X(c.from)} y={top} width={Math.max(1, X(c.to) - X(c.from))} height={bottom - top} fill={SHADE[c.kind]} opacity={0.14} />
          ))}
          {zones.map(([a, b], k) => (
            <rect key={`z${k}`} x={X(a)} y={top} width={Math.max(1, X(b) - X(a))} height={bottom - top} fill={PALETTE.gridLine} opacity={0.5} />
          ))}
          {!p.everywhere && unchecked.map((u, k) => (
            <rect key={`u${k}`} x={X(u.from.offset)} y={top} width={Math.max(1, X(u.to.offset) - X(u.from.offset))} height={bottom - top} fill="url(#ride-hatch)" />
          ))}
          {tints.map(({ f, i }) => (
            <rect key={`f${i}`} data-finding={i} className="ride-chart-finding" x={X(f.from.offset)} y={top} width={Math.max(4, X(f.to.offset) - X(f.from.offset))}
              height={bottom - top} fill={PALETTE.danger} opacity={0.16} />
          ))}
          {/* what lies over the red stretches lets a click through to them */}
          <g pointerEvents="none">
          {yTicks.map(y => <line key={y} x1={MARGIN.left} x2={MARGIN.left + plotW} y1={Y(y)} y2={Y(y)} stroke={PALETTE.gridLine} />)}
          {offsets.slice(1).map((o, k) => <line key={`o${k}`} x1={X(o)} x2={X(o)} y1={top} y2={bottom} stroke={PALETTE.axis} strokeDasharray="2 3" />)}
          {lo < 0 && hi > 0 && <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={Y(0)} y2={Y(0)} stroke={PALETTE.label} strokeWidth={0.8} />}
          {runs.map((r, k) => <line key={`l${k}`} x1={X(r.from)} x2={X(r.to)} y1={Y(r.value)} y2={Y(r.value)} stroke={PALETTE.danger} strokeWidth={1.2} strokeDasharray="6 4" />)}
          {p.lines.map(([key, name]) => series[key] && (
            <path key={`${key}-${name}`} d={path(xs, series[key], i0, i1, X, Y)} fill="none" stroke={COLORS[name]} strokeWidth={THIN.has(name) ? 1.1 : 1.5}
              strokeDasharray={DASHED.has(name) ? '4 3' : undefined} strokeLinejoin="round" />
          ))}
          {cursor != null && <line x1={X(cursor)} x2={X(cursor)} y1={top} y2={bottom} stroke={PALETTE.textSoft} strokeWidth={0.8} />}
          </g>
        </g>
        {yTicks.map(y => (
          <text key={y} x={MARGIN.left - 5} y={Y(y) + 3.5} textAnchor="end" className="ride-chart-tick">{num(y, { digits: decimals })}</text>
        ))}
      </g>
    )
  })

  // the tracks' names along the top, where there is room for them
  const names = route.pieces.map((piece, k) => {
    const a = Math.max(offsets[k] ?? 0, s0), b = Math.min(offsets[k + 1] ?? length, s1)
    if (X(b) - X(a) < 40) return null
    return <text key={k} x={(X(a) + X(b)) / 2} y={MARGIN.top - 12} textAnchor="middle" className="ride-chart-track">{trackName(tracksById.get(piece.trackId))}</text>
  })
  const lastBottom = MARGIN.top + shownPanels.length * (PANEL.title + PANEL.plot + PANEL.gap) - PANEL.gap

  return (
    <div ref={boxRef} className="ride-charts-box">
      {size && (
        <div className="ride-charts-zoom">
          <label>
            {t('ride_zoom')}
            <input type="range" min="0" max={zoomSteps} step="1" value={zoomValue} onChange={onZoomSlider} aria-label={t('ride_zoom')} />
          </label>
          <button type="button" className="ui-btn" onClick={() => setView(limitView(kFit, 0))}>{t('ride_fit')}</button>
          <span className="ride-charts-hint">{t('ride_zoom_hint')}</span>
        </div>
      )}
      {size && (
        <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`}
          className={`ride-charts${drag.dragging ? ' dragging' : ''}`} fontFamily="sans-serif"
          {...drag.handlers} onPointerMove={onPointerMove} onPointerLeave={() => point(null)} onDoubleClick={() => setView(null)}>
          <defs>
            {/* in the drawing itself, so that an exported SVG looks the same */}
            <style>{`.ride-chart-title{font-size:11px;font-weight:600;fill:${PALETTE.textStrong}}.ride-chart-readout{font-size:10px;fill:${PALETTE.textSoft}}.ride-chart-tick{font-size:10px;fill:${PALETTE.textDark}}.ride-chart-track{font-size:10px;fill:${PALETTE.label}}`}</style>
            <pattern id="ride-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={PALETTE.white} />
              <line x1="0" y1="0" x2="0" y2="6" stroke={PALETTE.gridLine} strokeWidth="3" />
            </pattern>
          </defs>
          <rect width={W} height={H} fill={PALETTE.white} />
          {names}
          {panelsSvg}
          {sTicks.map(s => (
            <text key={s} x={X(s)} y={lastBottom + 16} textAnchor="middle" className="ride-chart-tick">{num(s, { digits: 0 })}</text>
          ))}
          <text x={W - MARGIN.right} y={lastBottom + 16} textAnchor="end" className="ride-chart-tick">{t('ride_axis')}</text>
        </svg>
      )}
      {size && (
        <div ref={scrollRef} className="ride-charts-scroll" onScroll={onScrollBar} style={{ marginLeft: MARGIN.left, width: plotW }}>
          <div className="ride-charts-scroll-track" style={{ width: contentW }} />
        </div>
      )}
    </div>
  )
}
