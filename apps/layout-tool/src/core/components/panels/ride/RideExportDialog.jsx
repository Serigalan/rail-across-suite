import { useState } from 'react'
import { RIDE_SVG_MM_PER_KM, RIDE_SVG_MM_PER_UNIT, panelsFor, rideSvg, rideSvgSize } from '../../../utils/ride'
import { downloadText } from '../../../utils/common'
import { useI18n } from '../../../locales/i18nContext'
import { useProject } from '../../../hooks/useStore'
import NumberInput from '../../form/NumberInput'
import Modal from '../../Modal'

/** Room left around a finding's stretch when it is the stretch drawn [m]. */
const AROUND = 200

/**
 * The export of a way's diagrams (Prüfen › Physikalische Kennwerte): which
 * bands, over which stretch — the whole way, the stretch the overlay shows,
 * a finding's stretch with room around it, or one typed in —, and to which
 * scale: millimetres per kilometre along the way, and for each band chosen
 * millimetres per unit of its values. An SVG drawing in millimetres.
 */
export default function RideExportDialog({ answer, title, trackNames, shown, view, focus, onClose }) {
  const { t, fill } = useI18n()
  const project = useProject()
  const length = answer.length
  const m = (s) => Math.round(s).toLocaleString('de')
  const zoomed = view && (view[0] > 0.5 || view[1] < length - 0.5)
  const around = focus?.from != null ? [Math.max(0, focus.from - AROUND), Math.min(length, focus.to + AROUND)] : null
  const available = panelsFor(answer)
  const [panels, setPanels] = useState(shown.length ? shown : available.map(p => p.id))
  const [stretch, setStretch] = useState(around ? 'focus' : zoomed ? 'view' : 'route')
  const [custom, setCustom] = useState({ from: String(Math.round(view?.[0] ?? 0)), to: String(Math.round(view?.[1] ?? length)) })
  const [mmPerKm, setMmPerKm] = useState(String(RIDE_SVG_MM_PER_KM))
  const [mmPerUnit, setMmPerUnit] = useState(Object.fromEntries(Object.entries(RIDE_SVG_MM_PER_UNIT).map(([k, v]) => [k, String(v)])))

  const range = (() => {
    if (stretch === 'view' && zoomed) return { from: Math.max(0, view[0]), to: Math.min(length, view[1]) }
    if (stretch === 'focus' && around) return { from: around[0], to: around[1] }
    if (stretch === 'custom') return { from: Math.max(0, Number(custom.from)), to: Math.min(length, Number(custom.to)) }
    return { from: 0, to: length }
  })()
  const scale = { mmPerKm: Number(mmPerKm), mmPerUnit: Object.fromEntries(Object.entries(mmPerUnit).map(([k, v]) => [k, Number(v)])) }
  const chosen = available.filter(p => panels.includes(p.id))
  const ok = chosen.length > 0 && Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from
    && scale.mmPerKm > 0 && chosen.every(p => scale.mmPerUnit[p.id] > 0)
  const options = { panels, range, scale }
  const size = ok ? rideSvgSize(answer, options) : null

  const toggle = (id) => setPanels(ps => (ps.includes(id) ? ps.filter(p => p !== id) : available.map(p => p.id).filter(p => p === id || ps.includes(p))))
  const download = () => {
    const svg = rideSvg(answer, options, {
      title,
      subtitle: fill('ride_export_subtitle', { from: m(range.from), to: m(range.to), scale: m(1e6 / scale.mmPerKm) }),
      band: (id) => t(`ride_p_${id}`),
      legend: (name) => t(`ride_l_${name}`),
      station: t('ride_axis'),
      tracks: trackNames,
    })
    const file = `${project?.title ?? ''}_${title}_${m(range.from)}-${m(range.to)}.svg`.replace(/[\\/:*?"<>|→]/g, '_').replace(/\s+/g, ' ')
    downloadText(svg, file, 'image/svg+xml')
  }

  return (
    <Modal title={t('ride_export_title')} onClose={onClose} className="band-export-dialog"
      actions={<>
        <button type="button" className="ui-btn" onClick={onClose}>{t('btn_cancel')}</button>
        <button type="button" className="ui-btn ui-btn-primary" disabled={!ok} onClick={download}>{t('bands_export_svg')}</button>
      </>}>
      <p className="modal-message">{t('ride_export_desc')}</p>

      <span className="create-element-section">{t('ride_export_bands')}</span>
      <div className="ride-export-bands">
        {available.map(p => (
          <label key={p.id}>
            <input type="checkbox" checked={panels.includes(p.id)} onChange={() => toggle(p.id)} /> {t(`ride_p_${p.id}`)}
          </label>
        ))}
      </div>

      <span className="create-element-section">{t('bands_export_stretch')}</span>
      <div className="form-field">
        <label>{t('bands_export_stretch')}</label>
        <select className="settings-select" value={stretch} onChange={e => setStretch(e.target.value)}>
          <option value="route">{fill('ride_export_stretch_route', { to: m(length) })}</option>
          {zoomed && <option value="view">{fill('bands_export_stretch_view', { from: m(view[0]), to: m(view[1]) })}</option>}
          {around && <option value="focus">{fill('ride_export_stretch_focus', { from: m(around[0]), to: m(around[1]) })}</option>}
          <option value="custom">{t('bands_export_stretch_custom')}</option>
        </select>
      </div>
      {stretch === 'custom' && (
        <>
          <div className="form-field">
            <label>{t('bands_export_from')}</label>
            <NumberInput min="0" step={50} value={custom.from} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} unit="m" />
          </div>
          <div className="form-field">
            <label>{t('bands_export_to')}</label>
            <NumberInput min="0" step={50} value={custom.to} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} unit="m" />
          </div>
        </>
      )}

      <span className="create-element-section">{t('ride_export_scale')}</span>
      <div className="form-field">
        <label>{t('speed_ranges_scale_length')}</label>
        <NumberInput min="1" step={10} value={mmPerKm} onChange={e => setMmPerKm(e.target.value)} unit="mm" />
      </div>
      {scale.mmPerKm > 0 && <p className="msg-hint">{fill('speed_ranges_scale_length_is', { n: Math.round(1e6 / scale.mmPerKm).toLocaleString('de') })}</p>}
      {chosen.map(p => (
        <div className="form-field" key={p.id}>
          <label>{fill('ride_export_scale_band', { band: t(`ride_p_${p.id}`), unit: p.unit })}</label>
          <NumberInput min="0.01" step="any" value={mmPerUnit[p.id]} onChange={e => setMmPerUnit(u => ({ ...u, [p.id]: e.target.value }))} unit="mm" />
        </div>
      ))}
      {size && <p className="msg-hint">{fill('speed_ranges_svg_size', { w: Math.round(size.W), h: Math.round(size.H) })}</p>}
    </Modal>
  )
}
