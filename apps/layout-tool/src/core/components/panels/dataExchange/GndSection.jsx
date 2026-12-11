import { useState } from 'react'
import { encodeWindows1252, exportGndAscii } from '../../../utils/exchange'
import { downloadBlob } from '../../../utils/common'
import { useI18n } from '../../../locales/i18nContext'
import { useProject, useSwitches, useTracks } from '../../../hooks/useStore'
import MessageList from '../../form/MessageList'
import ExchangeSection from './ExchangeSection'

/** The fields a file needs beside the project: Auftrag and Bearbeiter (8 characters each), Nummernbezirk, line and Betriebsstelle. */
const FIELDS = [
  { key: 'auftrag', labelKey: 'data_exchange_gnd_auftrag', max: 8 },
  { key: 'bearbeiter', labelKey: 'data_exchange_gnd_bearbeiter', max: 8 },
  { key: 'bezirk', labelKey: 'data_exchange_gnd_bezirk', max: 2, placeholder: 'AA' },
  { key: 'strecke', labelKey: 'data_exchange_gnd_strecke', max: 4, placeholder: '0000' },
  { key: 'bst', labelKey: 'data_exchange_gnd_bst', max: 8 },
]

/**
 * The project as the DB ASCII interface of the Gleisnetzdaten (format version
 * 6, „AGON“): the Übergabedatei GND-Edit imports — points, Lage, heights,
 * alignment, gradient, cant, kilometrage and nodes (gndAscii.js), written in
 * the Windows code page.
 */
export default function GndSection() {
  const { t, fill } = useI18n()
  const project = useProject()
  const tracks = useTracks()
  const switches = useSwitches()
  const [form, setForm] = useState({ auftrag: '', bearbeiter: '', bezirk: '', strecke: '', bst: '' })
  const [done, setDone] = useState(null)
  const [notes, setNotes] = useState([])

  const exportIt = () => {
    try {
      const opts = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim()))
      const { text, counts, notes: said } = exportGndAscii({ tracks, switches, kmLines: project?.kmLines ?? [] }, opts)
      downloadBlob(new Blob([encodeWindows1252(text)], { type: 'text/plain' }), `${project?.title || 'Projekt'}_GND.asc`)
      setDone(fill('data_exchange_gnd_done', { points: counts[11], elements: counts[21], gradients: counts[22], km: counts[24], nodes: counts[31] }))
      setNotes([
        ...(!form.auftrag.trim() || !form.bearbeiter.trim() ? [t('data_exchange_gnd_required')] : []),
        ...said.map(n => fill(`data_exchange_${n.key}`, n)),
      ])
    } catch (e) {
      setDone(null)
      const full = /^gnd_points_full:(.*)$/.exec(e.message)
      setNotes([full ? fill('data_exchange_gnd_points_full', { prefix: full[1] }) : e.message])
    }
  }

  return (
    <ExchangeSection title={t('data_exchange_gnd')} description={t('data_exchange_gnd_desc')}>
      {FIELDS.map(({ key, labelKey, max, placeholder }) => (
        <div className="form-field" key={key}>
          <label>{t(labelKey)}</label>
          <input type="text" value={form[key]} maxLength={max} placeholder={placeholder}
            onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} />
        </div>
      ))}
      <button className="ui-btn ui-btn-primary ui-btn-block mt-4" disabled={!project || !tracks.length} onClick={exportIt}>
        {t('data_exchange_export')}
      </button>
      {done && <p className="msg-ok msg-small">{done}</p>}
      <MessageList items={notes} kind="warn" />
    </ExchangeSection>
  )
}
