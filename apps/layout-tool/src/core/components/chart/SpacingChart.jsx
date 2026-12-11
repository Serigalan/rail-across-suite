import { useRef } from 'react'
import { useElementSize } from './useChartViewport'
import { niceStep, ticks } from '../../utils/common'
import { useI18n } from '../../locales/i18nContext'
import { PALETTE } from '../../styles/palette'

const H = 170
const PAD = { left: 52, right: 10, top: 22, bottom: 22 }
// The distance axis's steps go down to centimetres: a spacing changes by little.
const Y_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]

/**
 * The spacing of two tracks over the first one's station (MapMeasure):
 * `samples` as trackSpacing gives them, the distance drawn unsigned in m,
 * broken where the second track is not beside the first. It follows the
 * pointer: `onCursor(station | null)` hears the station under it, `cursor`
 * is the one to draw, with its distance above; a click is `onPick(station)`.
 */
export default function SpacingChart({ samples, cursor = null, onCursor = null, onPick = null }) {
  const { t, num } = useI18n()
  const boxRef = useRef(null)
  const size = useElementSize(boxRef)
  const W = size?.w ?? 420
  const there = samples.filter(x => x.offset != null)
  if (!there.length) return <div ref={boxRef} className="spacing-chart" />
  const s0 = samples[0].station, s1 = Math.max(samples[samples.length - 1].station, s0 + 1)
  const d = there.map(x => Math.abs(x.offset))
  let lo = Math.min(...d), hi = Math.max(...d)
  // A spacing that hardly changes is shown on a band of at least 10 cm.
  if (hi - lo < 0.1) { const m = (hi + lo) / 2; lo = m - 0.05; hi = m + 0.05 }
  const margin = (hi - lo) * 0.08
  lo = Math.max(0, lo - margin); hi += margin
  const x = (s) => PAD.left + (s - s0) / (s1 - s0) * (W - PAD.left - PAD.right)
  const y = (v) => PAD.top + (hi - v) / (hi - lo) * (H - PAD.top - PAD.bottom)
  const sAt = (px) => s0 + (px - PAD.left) / (W - PAD.left - PAD.right) * (s1 - s0)
  // The line, broken where the second track is not beside the first.
  let path = '', open = false
  for (const p of samples) {
    if (p.offset == null) { open = false; continue }
    path += `${open ? 'L' : 'M'}${x(p.station).toFixed(1)},${y(Math.abs(p.offset)).toFixed(1)}`
    open = true
  }
  const yStep = Y_STEPS.find(v => v * (H - PAD.top - PAD.bottom) / (hi - lo) >= 28) ?? 50
  const xStep = niceStep(60, (W - PAD.left - PAD.right) / (s1 - s0))
  const yDigits = yStep >= 1 ? 0 : yStep >= 0.1 ? 1 : 2
  let at = null
  if (cursor != null) {
    for (const p of samples) if (!at || Math.abs(p.station - cursor) < Math.abs(at.station - cursor)) at = p
  }
  const stationAt = (e) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    return px < PAD.left || px > W - PAD.right ? null : sAt(px)
  }
  return (
    <div ref={boxRef} className="spacing-chart">
      <svg width={W} height={H} role="img" aria-label={t('measure_spacing_chart')}
        onPointerMove={onCursor ? (e) => onCursor(stationAt(e)) : undefined}
        onPointerLeave={onCursor ? () => onCursor(null) : undefined}
        onClick={onPick ? (e) => { const s = stationAt(e); if (s != null) onPick(s) } : undefined}>
        {ticks(lo, hi, yStep).map(v => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke={PALETTE.gridLine} strokeWidth={1} />
            <text className="chart-label" x={PAD.left - 4} y={y(v) + 3} textAnchor="end">{num(v, { digits: yDigits })}</text>
          </g>
        ))}
        <text className="chart-label" x={4} y={12}>{t('measure_spacing_axis')}</text>
        {ticks(s0, s1, xStep).map(s => (
          <text key={s} className="chart-label" x={x(s)} y={H - 6} textAnchor="middle">{num(s, { digits: 0 })}</text>
        ))}
        <path d={path} fill="none" stroke={PALETTE.mapMeasure} strokeWidth={1.75} />
        {at && (
          <g pointerEvents="none">
            <line x1={x(at.station)} x2={x(at.station)} y1={PAD.top} y2={H - PAD.bottom} stroke={PALETTE.mapHover} strokeWidth={1} strokeDasharray="2 2" />
            {at.offset != null && (
              <circle cx={x(at.station)} cy={y(Math.abs(at.offset))} r={3.5} fill={PALETTE.mapHover} stroke={PALETTE.white} strokeWidth={1.5} />
            )}
            <text className="chart-readout-label" x={Math.min(Math.max(x(at.station), PAD.left + 70), W - PAD.right - 70)} y={PAD.top - 8}
              textAnchor="middle" fill={PALETTE.mapHover}>
              {`${num(at.station, { digits: 1 })} m · ${at.offset != null ? num(Math.abs(at.offset), { digits: 3, unit: 'm' }) : t('measure_spacing_none')}`}
            </text>
          </g>
        )}
      </svg>
    </div>
  )
}
