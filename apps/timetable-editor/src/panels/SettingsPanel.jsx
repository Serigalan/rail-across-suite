import { LANGUAGE_NAMES, SelectField } from '@rail-across/ui'
import { InfoPanel } from '../Info.jsx'

/** The settings: the language, the suite's choice for every module. */
export default function SettingsPanel({ t, language, setLanguage }) {
  return (
    <InfoPanel title={t('section_settings')} info={t('section_settings_intro')} label={t('info')}>
      <div className="ui-fields">
        <SelectField wide label={t('language')} value={language}
          options={Object.entries(LANGUAGE_NAMES).map(([value, label]) => ({ value, label }))}
          onChange={(v) => v && setLanguage?.(v)} />
      </div>
    </InfoPanel>
  )
}
