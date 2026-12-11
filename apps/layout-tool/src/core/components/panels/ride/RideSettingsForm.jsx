import { useState } from 'react'
import { BUILT_IN } from '@rail-across/vehicles'
import { downloadJSON, readFileText } from '../../../utils/common'
import { mergeSettings, proposedSettings, settingsFromFile } from '../../../utils/ride'
import { useI18n } from '../../../locales/i18nContext'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import FilePickButton from '../../form/FilePickButton'

/** The fields of each group: key, unit, step. */
const GROUPS = [
  ['limitsCoach', 'limits', [
    ['lateral', 'm/s²', 0.01], ['step', 'm/s²', 0.01], ['jerk', 'm/s³', 0.05], ['rollRate', '°/s', 0.1], ['rollAcceleration', 'm/s²', 0.01], ['rollAngle', '°', 0.01], ['force', 'kN', 0.5],
    ['switchStep', 'm/s²', 0.01], ['switchJerk', 'm/s³', 0.05],
  ]],
  ['limitsWagon', 'limits', [['twist', 'mm/m', 0.1], ['excess', 'm/s²', 0.01], ['freightLateral', 'm/s²', 0.01], ['freightForce', 'kN', 0.5]]],
  ['coach', 'coach', [
    ['pivots', 'm', 0.5], ['wheelbase', 'm', 0.1], ['cogHeight', 'm', 0.05], ['bodyMass', 't', 1], ['bogieMass', 't', 1], ['bogieHeight', 'm', 0.05], ['springHeight', 'm', 0.05],
    ['gyration', 'm', 0.05], ['yawGyration', 'm', 0.1], ['lateralStiffness', 'kN/m', 10], ['rollStiffness', 'kNm/rad', 50], ['lateralDamping', 'kNs/m', 1], ['rollDamping', 'kNms/rad', 1],
    ['guidanceStiffness', 'kN/m', 50], ['guidanceDamping', 'kNs/m', 5],
    ['freePlay', 'mm', 1], ['stepTime', 's', 0.05], ['axles', '', 1],
  ]],
  ['wagon', 'wagon', [
    ['wheelbase', 'm', 0.1], ['pivots', 'm', 0.5], ['loadedMass', 't', 1], ['loadedCog', 'm', 0.05], ['axles', '', 1], ['maxSpeed', 'km/h', 5],
    ['slowShare', '', 0.05], ['slowMin', 'km/h', 5], ['rollPole', 'm', 0.05], ['gyration', 'm', 0.05], ['rollFrequency', 'Hz', 0.1], ['rollDamping', '', 0.01],
  ]],
  ['search', null, [['cover', 'm', 50], ['maxRoutes', '', 100], ['step', 'm', 0.05], ['topSpeed', 'km/h', 10], ['curveAcceleration', 'm/s²', 0.05]]],
]

/** The OSRD vehicles a run may be made with. */
const VEHICLES = BUILT_IN.map(e => ({ key: e.key, name: e.vehicle.name }))

/**
 * The settings of the physical figures (all of them proposals): the limits,
 * the two reference vehicles, the trains of the runs, the search. Changed
 * one by one; restored to the proposals, exported to a file and read from
 * one, to hand them on.
 */
export default function RideSettingsForm({ settings, defaults, onChange }) {
  const { t } = useI18n()
  const set = (part, key, text) => {
    const next = structuredClone(settings)
    const value = text === '' ? '' : Number(text)
    if (part) next[part][key] = value
    else next[key] = value
    onChange(mergeSettings(proposedSettings(defaults), next))
  }
  const valueOf = (part, key) => (part ? settings[part]?.[key] : settings[key])
  const setTrain = (key, value) => onChange({ ...settings, trains: { ...settings.trains, [key]: value } })
  // A file that holds no settings is said under the buttons, in the panel's own words.
  const [failed, setFailed] = useState(false)
  const importFile = async (file) => {
    const text = await readFileText(file)
    const read = settingsFromFile(text, defaults)
    setFailed(!read)
    if (read) onChange(read)
  }

  return (
    <div className="ride-settings">
      <p className="selecting-hint">{t('ride_proposal_note')}</p>
      <div className="ride-settings-actions">
        <button type="button" className="ui-btn" onClick={() => onChange(proposedSettings(defaults))}>{t('ride_reset')}</button>
        <button type="button" className="ui-btn" onClick={() => downloadJSON({ rideSettings: settings }, 'physikalische-kennwerte.json')}>{t('ride_export')}</button>
        <FilePickButton className="ui-btn" accept=".json,application/json" onFile={importFile}>{t('ride_import')}</FilePickButton>
      </div>
      {failed && <p className="form-error">{t('ride_import_failed')}</p>}
      {GROUPS.map(([group, part, fields]) => (
        <FormSection key={group} title={t(`ride_s_${group}`)} folded={group !== 'limitsCoach' && group !== 'limitsWagon'}>
          {fields.map(([key, unit, step]) => (
            <div className="form-field" key={key}>
              <label>{t(`ride_f_${group}_${key}`)}</label>
              <NumberInput value={valueOf(part, key)} step={step} min="0" unit={unit || undefined} onChange={(e) => set(part, key, e.target.value)} />
            </div>
          ))}
        </FormSection>
      ))}
      <FormSection title={t('ride_s_trains')} folded>
        <div className="form-field">
          <label>{t('ride_f_trains_coach')}</label>
          <select value={settings.trains?.coach ?? 'auto'} onChange={(e) => setTrain('coach', e.target.value)}>
            <option value="auto">{t('ride_train_auto')}</option>
            {VEHICLES.map(v => <option key={v.key} value={v.key}>{v.name}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label>{t('ride_f_trains_freight')}</label>
          <select value={settings.trains?.freight ?? ''} onChange={(e) => setTrain('freight', e.target.value)}>
            {VEHICLES.map(v => <option key={v.key} value={v.key}>{v.name}</option>)}
          </select>
        </div>
      </FormSection>
    </div>
  )
}
