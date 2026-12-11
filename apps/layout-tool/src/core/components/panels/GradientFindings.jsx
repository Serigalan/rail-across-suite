import { useProject } from '../../hooks/useStore'
import { checkVertical, jointFindingCount, trackJoints, verticalFindings } from '../../utils/elevation'
import { ruleById, severityLabelKey } from '@rail-across/core/rules'
import { ldsStretch } from '@rail-across/core/switch'
import { useI18n } from '../../locales/i18nContext'

/**
 * What the Höhenplan rules of DB Ril 800.0110 say about one track's gradient
 * — the list beside the profile, which draws the same findings in place.
 *
 * Read through the store's subscription, so it follows every height edited in
 * the profile. One line per rule, with how often it was found and where first,
 * in the colour of its step, as RuleFindings lists a dialog's. The switches
 * on the track are listed apart, with their button (SwitchHeightsList).
 */
export default function GradientFindings({ trackId }) {
  const { t, fill } = useI18n()
  const project = useProject()
  const track = project?.tracks?.find(tr => tr.id === trackId)
  if (!track) return <p className="selecting-hint">{t('elevation_rules_pick')}</p>
  if (!(track.heights?.length >= 2)) {
    return <p className="selecting-hint">{t('elevation_rules_none')}</p>
  }

  const check = checkVertical(track, { project, switches: project.switches })
  const found = verticalFindings(check)
  const unchecked = check.curves.filter(c => c.unchecked).length
  const where = (entry) => (entry.station ?? entry.from).toFixed(1)
  // At its ends: joints apart or a marked change not rounded (decision 0019), told in full under "Gradientenenden".
  const joints = jointFindingCount(trackJoints(project, track))
  // Between the two ldS of a crossover's connection: as steep as the two main routes make it (decision 0021), said.
  const steep = ldsStretch(project.tracks, project.switches ?? [], track)
  const steepOff = steep && (Math.abs(steep.changeAtFrom) > 1 + 1e-6 || Math.abs(steep.changeAtTo) > 1 + 1e-6)

  return (
    <>
      {found.length || joints ? (
        <ul className="rule-findings">
          {found.map(f => (
            <li key={`${f.id}|${f.severity}`} className={`rule-sev-${f.severity}`}>
              {f.id} · {t(severityLabelKey(f.severity))}: {ruleById(f.id)?.title}
              {f.places > 1 && ` (${f.places}×)`}
              {' — '}{fill('elevation_rules_at', { station: where(f.first) })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rule-findings rule-findings-ok">✓ {t('elevation_rules_ok')}</p>
      )}
      {unchecked > 0 && <p className="selecting-hint">{fill('elevation_rules_unchecked', { n: unchecked })}</p>}
      {joints > 0 && <p className="form-error">{fill('elevation_rules_joints', { n: joints })}</p>}
      {steep && (
        <p className={steepOff ? 'rule-findings rule-sev-warning' : 'selecting-hint'}>
          {fill('elevation_lds_stretch', {
            from: steep.from.toFixed(1), to: steep.to.toFixed(1), grade: steep.grade.toFixed(2),
            a: steep.changeAtFrom.toFixed(2), b: steep.changeAtTo.toFixed(2),
          })}
        </p>
      )}
    </>
  )
}
