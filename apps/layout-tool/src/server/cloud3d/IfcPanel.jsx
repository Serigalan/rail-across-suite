import { useState } from 'react'
import { exportIfc, ifcFileName, ifcSummary, model3dText } from '@rail-across/model3d'
import { crsName } from '@rail-across/core/geometry'
import { Button, Checkbox, DownloadIcon, Field, Message, Section } from '@rail-across/ui'
import { useI18n } from '../../core/locales/i18nContext'
import InfoTip from '../../core/components/form/InfoTip'
import FilePickButton from '../../core/components/form/FilePickButton'
import { MODEL_KINDS } from './model'

/** What the IFC export is set to, kept in this browser: the kinds left out, the alignments, the state. */
const SETTINGS_KEY = 'olt.cloud3d.ifcExport.v1'
const SETTINGS = { skip: [], alignments: true, day: '' }

function loadSettings() {
  try {
    return { ...SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return { ...SETTINGS }
  }
}

/**
 * IFC in the 3D window (decision 0018): the export of the model shown — its
 * settings the kinds of body, the alignments, the state (all, the existing,
 * the final one or a day) and the file's name — and the IFC models read in
 * beside it (useIfcModels), each to be shown, looked at or taken out again.
 * `project` the record shown, `counts` the model's bodies by kind, `ready`
 * whether the view stands, `ifc` useIfcModels.
 */
export default function IfcPanel({ project, counts, ready, ifc }) {
  const { t, fill, language } = useI18n()
  const m3 = (key, params) => model3dText(language, key, params)
  const [settings, setSettings] = useState(loadSettings)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [written, setWritten] = useState(null)
  const [error, setError] = useState(null)

  const change = (key, value) => setSettings(s => {
    const next = { ...s, [key]: value }
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)) } catch { /* kept for this window only */ }
    return next
  })
  const kinds = MODEL_KINDS.filter(k => counts?.[k])
  const day = settings.day === 'date' ? date || null : settings.day || null
  const title = name.trim() || project?.title

  const write = () => {
    setError(null)
    try {
      const out = exportIfc({
        project, title, day: day ?? undefined, alignments: settings.alignments,
        kinds: MODEL_KINDS.filter(k => !settings.skip.includes(k)),
      })
      setWritten({ file: out.file, ...ifcSummary(out) })
    } catch (err) {
      setWritten(null)
      setError(err.detail ?? err.message ?? String(err))
    }
  }

  return (
    <div className="cloud3d-divided">
      <Section title={<>{t('cloud3d_ifc_export')}<InfoTip text={m3('export_hint')} /></>}>
        <Field label={t('cloud3d_ifc_name')}>
          <input type="text" value={name} placeholder={ifcFileName(project?.title).replace(/\.ifc$/, '')}
            onChange={e => setName(e.target.value)} />
        </Field>
        <Field label={t('cloud3d_ifc_day')}>
          <select value={settings.day} onChange={e => change('day', e.target.value)}>
            {['', 'existing', 'final', 'date'].map(d => <option key={d} value={d}>{t(`cloud3d_ifc_day_${d || 'all'}`)}</option>)}
          </select>
        </Field>
        {settings.day === 'date' && (
          <Field label={t('cloud3d_ifc_date')}>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </Field>
        )}
        <p className="ui-muted">{t('cloud3d_ifc_kinds')}</p>
        {kinds.map(kind => (
          <Checkbox key={kind} label={t(`cloud3d_model_${kind}`)} checked={!settings.skip.includes(kind)}
            onChange={on => change('skip', on ? settings.skip.filter(k => k !== kind) : [...settings.skip, kind])} />
        ))}
        <Checkbox label={t('cloud3d_ifc_alignments')} checked={settings.alignments} onChange={on => change('alignments', on)} />
        <div className="ui-row">
          <Button variant="primary" icon={<DownloadIcon size={16} />} onClick={write}
            disabled={!project || (settings.day === 'date' && !date)}>
            {m3('export')}
          </Button>
        </div>
        {error && <Message tone="error">{m3('export_failed', { error })}</Message>}
        {written && <Message tone="ok">{m3('written', written)}</Message>}
        {written?.notWritten > 0 && <Message tone="warn">{m3('not_written', { n: written.notWritten })}</Message>}
        {written?.defaulted > 0 && <Message tone="warn">{m3('defaulted', { n: written.defaulted })}</Message>}
      </Section>
      <Section title={<>{t('cloud3d_ifc_import')}<InfoTip text={t('cloud3d_ifc_import_hint')} /></>}>
        <FilePickButton accept=".ifc,.IFC" className="ui-btn" disabled={!ready || ifc.busy} onFile={ifc.read}>
          {t(ifc.busy ? 'cloud3d_ifc_reading' : 'cloud3d_ifc_choose')}
        </FilePickButton>
        {ifc.error && (
          <Message tone="error">{ifc.error === 'no_bodies' ? t('cloud3d_ifc_no_bodies') : fill('cloud3d_ifc_failed', { error: ifc.error })}</Message>
        )}
        {ifc.models.map(m => (
          <div key={m.key}>
            <div className="cloud3d-row">
              <Checkbox label={m.name} checked={m.visible} onChange={on => ifc.show(m.key, on)} />
              <span className="cloud3d-count">{m.elements.toLocaleString()}</span>
            </div>
            <p className="ui-muted">
              {m.georeferenced
                ? fill('cloud3d_ifc_placed', { crs: m.epsg ? crsName(m.epsg) ?? `EPSG ${m.epsg}` : t('cloud3d_ifc_crs_unknown') })
                : t('cloud3d_ifc_not_placed')}
              {' · '}
              <button type="button" className="ui-link" onClick={() => ifc.frame(m.key)}>{t('cloud3d_ifc_show')}</button>
              {' · '}
              <button type="button" className="ui-link" onClick={() => ifc.remove(m.key)}>{t('cloud3d_ifc_remove')}</button>
            </p>
          </div>
        ))}
      </Section>
    </div>
  )
}
