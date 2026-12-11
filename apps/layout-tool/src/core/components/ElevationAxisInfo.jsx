import FormSection from './form/FormSection'
import GradientFindings from './panels/GradientFindings'
import TrackEndsSection from './panels/TrackEndsSection'
import { useI18n } from '../locales/i18nContext'

/**
 * The Höhenplan's tab "Achsinformationen": for each track on show what the
 * Höhenplan rules say of its gradient (GradientFindings) and its two ends
 * with the tracks joined there (TrackEndsSection, decision 0019) — side by
 * side where there is room. A route lists its tracks one after the other,
 * each under its name.
 */
export default function ElevationAxisInfo({ parts }) {
  const { t } = useI18n()
  const many = parts.length > 1
  return (
    <div className="elevation-axis-info">
      {parts.map((p, i) => (
        <div key={`${p.trackId}|${i}`} className="elevation-axis-track">
          {many && <h4 className="elevation-axis-name">{p.track.name || p.trackId.slice(0, 8)}</h4>}
          <div className="elevation-axis-cols">
            <FormSection title={t('elevation_rules')}>
              <GradientFindings trackId={p.trackId} />
            </FormSection>
            <TrackEndsSection trackId={p.trackId} />
          </div>
        </div>
      ))}
    </div>
  )
}
