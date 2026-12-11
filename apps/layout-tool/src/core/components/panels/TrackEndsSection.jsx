import { useState } from 'react'
import { fitEndAngles, jointGradeUpdates, jointHeightUpdates } from '@rail-across/core/track'
import { setHeightsForTracks as setHeightsForTracksKept, setTrackHeights as setTrackHeightsKept, drafted } from '../../storage'
import { useProject } from '../../hooks/useStore'
import { trackJoints } from '../../utils/elevation'
import FormSection from '../form/FormSection'
import InfoTip from '../form/InfoTip'
import NumberInput from '../form/NumberInput'
import { useI18n } from '../../locales/i18nContext'
// Edited in place: not committed until Committen at the panel's foot (decision 0017).
const setHeightsForTracks = drafted(setHeightsForTracksKept)
const setTrackHeights = drafted(setTrackHeightsKept)

/**
 * Both ends of a track's gradient (decision 0019): the height and angle an
 * end is set by — the angle typed here, the next point following —, the
 * gradient change next to the end (how far before the joint, its height and
 * radius, how far its curve reaches over), and every track end met there —
 * end to end, through a link, at a turnout or crossing —: whether height and
 * (where a train runs straight on) gradient are one across the joint, the
 * gradient change next to the joint on that side, a change marked on the
 * joint with the radius it is rounded with, and what HP.AR.01 says of it. A
 * joint that is apart is brought together from here ("Angleichen"): the
 * joined track takes this one's height and, running through, its angle.
 */
export default function TrackEndsSection({ trackId }) {
  const { t, fill, num } = useI18n()
  const project = useProject()
  const track = project?.tracks?.find(tr => tr.id === trackId)
  const [note, setNote] = useState(null)
  if (!track) return null
  const ends = trackJoints(project, track)
  const tracks = project.tracks ?? []
  const switches = project.switches ?? []
  const n = track.heights?.length ?? 0

  const indexOf = (end) => (end === 'BEGIN' ? 0 : n - 1)
  const atJoint = (end, patch) => setHeightsForTracks(jointHeightUpdates(tracks, switches, [{ trackId, index: indexOf(end), ...patch }]))
  const align = () => {
    const up = jointGradeUpdates(tracks, switches, [trackId], {})
    if (up.size) setHeightsForTracks(up, { carry: false })
    setNote(up.size ? null : t('elevation_joint_align_none'))
  }
  const writeAngle = (end, angle) => {
    const i = indexOf(end)
    setTrackHeights(trackId, track.heights.map((p, k) => (k === i ? { ...p, angle } : p)))
  }
  const fitAngle = (end, keepAngle) => {
    const up = fitEndAngles(tracks, [{ trackId, end }], keepAngle)
    if (up.size) setHeightsForTracks(up)
  }
  const deg = (a) => (a == null ? '–' : `${num(a, { digits: 4 })}°`)
  const m = (v) => num(v, { digits: 2 })

  /** The point next to a joint on one side, as a line: a gradient change with its height and radius, or a plain point. */
  const near = (p, side) => {
    // At a track of two points the next point is its other end: nothing to say of it here.
    if (!p || p.change == null) return null
    const where = { d: m(p.distance), side: t(side === 'before' ? 'elevation_near_before' : 'elevation_near_behind'), z: num(p.z, { digits: 3 }) }
    const change = Math.abs(p.change * 1000) > 0.005
    return (
      <>
        <p className="selecting-hint">
          {change
            ? fill('elevation_near_change', { ...where, rv: p.rv > 0 ? fill('elevation_near_rv', { rv: num(p.rv, { digits: 0 }) }) : t('elevation_near_no_rv') })
            : fill('elevation_near_plain', where)}
        </p>
        {change && p.over > 0.005 && <p className="selecting-hint">{fill('elevation_near_over', { over: m(p.over) })}</p>}
      </>
    )
  }

  return (
    <FormSection title={t('elevation_ends')} info={<InfoTip text={t('elevation_ends_hint')} />}>
      {!ends.length && <p className="selecting-hint">{t('elevation_end_none')}</p>}
      {ends.map(e => (
        <div key={e.end} className="track-end">
          <div className="track-end-head">
            <strong>{t(`elevation_end_${e.end}`)}</strong>
            <span>{num(e.z, { digits: 3 })} m</span>
            <label className="track-end-angle" title={t('elevation_end_angle_title')}>
              <span>{t('elevation_end_angle')}</span>
              <AngleField value={e.angle} onCommit={(a) => writeAngle(e.end, a)} />
            </label>
          </div>
          {e.angleOff && (
            <div className="track-end-off">
              <p className="form-error">{fill('elevation_end_angle_off', { angle: deg(e.angleOfHeights) })}</p>
              <button type="button" className="ui-btn ui-btn-small" onClick={() => fitAngle(e.end, true)}>{t('elevation_end_angle_follow')}</button>
              <button type="button" className="ui-btn ui-btn-small" onClick={() => fitAngle(e.end, false)}>{t('elevation_end_angle_read')}</button>
            </div>
          )}
          {e.joints.length > 0 && near(e.next, 'before')}
          {!e.joints.length && <p className="selecting-hint">{t('elevation_joint_none')}</p>}
          {e.joints.map(j => (
            <div key={`${j.trackId}|${j.endpoint}`} className="track-end-joint">
              <p>
                {fill('elevation_joint_to', { name: j.name || String(j.trackId).slice(0, 8) })}
                {j.switchName && <> · {fill('elevation_joint_via', { name: j.switchName })}</>}
                {!j.through && <> · {t('elevation_joint_branch')}</>}
              </p>
              {j.dz == null && <p className="selecting-hint">{t('elevation_joint_no_gradient')}</p>}
              {j.dz != null && !j.heightOff && !j.gradeOff && !j.kink && (
                <p className="msg-ok">✓ {t(j.through ? 'elevation_joint_ok' : 'elevation_joint_ok_height')}</p>
              )}
              {j.heightOff && <p className="form-error">{fill('elevation_joint_height', { mm: num(j.dz * 1000, { digits: 1 }) })}</p>}
              {j.gradeOff && <p className="form-error">{fill('elevation_joint_grade', { ds: num(j.ds, { digits: 2 }) })}</p>}
              {(j.heightOff || j.gradeOff) && (
                <button type="button" className="ui-btn ui-btn-small" title={t('elevation_joint_align_hint')} onClick={align}>
                  {t('elevation_joint_align')}
                </button>
              )}
              {j.through && !j.kink && near(j.next, 'behind')}
              {j.overlap && <p className="form-error">{t('elevation_joint_overlap')}</p>}
              {j.through && (
                <label className="ui-check track-end-kink">
                  <input type="checkbox" checked={!!j.kink} onChange={ev => atJoint(e.end, { kink: ev.target.checked ? true : null, ...(ev.target.checked ? {} : { rv: null }) })} />
                  <span>{t('elevation_joint_kink')}</span>
                </label>
              )}
              {j.through && j.kink && (
                <>
                  <p>{fill('elevation_joint_change', { z: num(e.z, { digits: 3 }), ds: num(j.ds ?? 0, { digits: 2 }) })}</p>
                  <label className="form-field">
                    <span>{t('elevation_joint_rv')}</span>
                    <RadiusField value={j.rv} onCommit={(rv) => atJoint(e.end, { rv: rv > 0 ? rv : null })} />
                  </label>
                  {j.curve?.severity === 'error' && <p className="form-error">{fill('elevation_joint_curve_missing', { free: num(j.curve.free, { digits: 1 }) })}</p>}
                  {j.curve?.severity === 'hint' && <p className="selecting-hint">{fill('elevation_joint_curve_extra', { free: num(j.curve.free, { digits: 1 }) })}</p>}
                  {!j.fits && <p className="form-error">{fill('elevation_joint_curve_long', { t: num(j.tangent, { digits: 1 }) })}</p>}
                </>
              )}
            </div>
          ))}
        </div>
      ))}
      {note && <p className="selecting-hint">{note}</p>}
    </FormSection>
  )
}

/** A number typed, applied on leaving the field (Enter leaves it); empty gives null, Escape drops it. */
function useDraft(onCommit) {
  const [draft, setDraft] = useState(null)
  const commit = () => {
    if (draft == null) return
    const text = String(draft).trim()
    const v = Number(text.replace(',', '.'))
    if (text === '') onCommit(null)
    else if (Number.isFinite(v)) onCommit(v)
    setDraft(null)
  }
  return {
    draft,
    props: {
      onChange: ev => setDraft(ev.target.value),
      onBlur: commit,
      // Enter leaves the field, which commits — once.
      onKeyDown: ev => { if (ev.key === 'Enter') ev.currentTarget.blur(); else if (ev.key === 'Escape') setDraft(null) },
    },
  }
}

/** The angle an end is set by [°], to 10⁻⁴° as typed. */
function AngleField({ value, onCommit }) {
  const { draft, props } = useDraft((v) => { if (v != null) onCommit(v) })
  return (
    <NumberInput step={0.0001} digits={4} unit="°" value={draft ?? (value == null ? '' : String(Math.round(value * 1e4) / 1e4))} {...props} />
  )
}

/** The radius of a marked change. */
function RadiusField({ value, onCommit }) {
  const { draft, props } = useDraft((v) => onCommit(v ?? 0))
  return <NumberInput step={100} digits={0} unit="m" value={draft ?? (value > 0 ? String(value) : '')} {...props} />
}
