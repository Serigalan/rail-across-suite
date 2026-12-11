import { useI18n } from '../../../locales/i18nContext'
import NumberInput from '../../form/NumberInput'
import { MAX_ARCS, arcSign, reverseJoint } from './arcsAsk'

const RAMPS = ['regular', 'minimum', 'none']
const FORMS = ['clothoid', 'bloss']

/** A radius with its sign turned over, as it was typed where it is not a number. */
const flip = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? v : -Number(v))

/**
 * The arcs laid between two straights (decision 0024): a transition at each
 * joint — before the first arc, between two, after the last — at least its
 * Regellänge, at least its Mindestlänge, or none, the optimizer free to
 * lengthen it (decision 0024), each in its own form, clothoid or Bloss;
 * between them each arc with its radius range, signed as it turns (+ right,
 * − left) — between two arcs that turn opposite ways (Gegenbögen) the joint is
 * a transition out of the one, the straight between them (Zwischengerade:
 * its length, 0 too, or empty: free) and a transition into the other —,
 * its cant (empty: the one proposed for the radius found), its own speed and
 * cant deficiency (empty: the dialog's speed, the Regelwert) and, optionally,
 * the stretch of the old axis it is held to, in metres from the stretch's
 * start. `arcs`, `transitions`, `forms` and `gaps` (n + 1 each) as the
 * request takes them; `onChange(arcs, transitions, forms, gaps)`.
 */
export default function ArcsFields({ arcs, transitions, forms, gaps, onChange }) {
  const { t, fill } = useI18n()
  const n = arcs.length
  const formOf = (j) => forms?.[j] ?? 'clothoid'
  const allForms = Array.from({ length: n + 1 }, (_, j) => formOf(j))
  const allGaps = Array.from({ length: n + 1 }, (_, j) => gaps?.[j] ?? null)
  const setArc = (i, key, value) => onChange(arcs.map((a, k) => (k === i ? { ...a, [key]: value } : a)), transitions, allForms, allGaps)
  const setRamp = (j, value) => onChange(arcs, transitions.map((m, k) => (k === j ? value : m)), allForms, allGaps)
  const setForm = (j, value) => onChange(arcs, transitions, allForms.map((f, k) => (k === j ? value : f)), allGaps)
  const setGap = (j, value) => onChange(arcs, transitions, allForms, allGaps.map((g, k) => (k === j ? value : g)))
  // Which way an arc turns, both its radii turned over.
  const turnOver = (i) => onChange(arcs.map((a, k) => (k === i ? { ...a, rMin: flip(a.rMin), rMax: flip(a.rMax) } : a)), transitions, allForms, allGaps)
  // A new arc after the last, with its range; a transition at its Regellänge between the two, in the form of the one before.
  const add = () => {
    const last = arcs[n - 1]
    onChange([...arcs, { rMin: last.rMin, rMax: last.rMax, cant: last.cant, speed: last.speed ?? null, uf: last.uf ?? null, from: null, to: null }],
      [...transitions.slice(0, n), 'regular', transitions[n]], [...allForms.slice(0, n), allForms[Math.max(0, n - 1)], allForms[n]],
      [...allGaps.slice(0, n), null, allGaps[n]])
  }
  // An arc taken out with the transition after it — the last one with the one before it.
  const remove = (i) => {
    const gone = i < n - 1 ? i + 1 : i
    onChange(arcs.filter((_, k) => k !== i), transitions.filter((_, k) => k !== gone), allForms.filter((_, k) => k !== gone),
      allGaps.filter((_, k) => k !== gone))
  }
  const rampLabel = (j) => (j === 0 ? t('reconnect_ramp_first')
    : j === n ? t('reconnect_ramp_last') : fill('reconnect_ramp_between', { a: String(j), b: String(j + 1) }))
  const value = (v) => (v == null ? '' : v)
  const optional = (i, key) => (e) => setArc(i, key, e.target.value === '' ? null : e.target.value)
  const ramp = (j) => (
    <div className="row">
      <div className="form-field grow">
        <label>{rampLabel(j)}</label>
        <select value={transitions[j]} onChange={e => setRamp(j, e.target.value)}>
          {RAMPS.map(m => <option key={m} value={m}>{t(`reconnect_ramp_${m}`)}</option>)}
        </select>
      </div>
      {transitions[j] !== 'none' && (
        <div className="form-field">
          <label>{t('reconnect_ramp_form')}</label>
          <select value={formOf(j)} onChange={e => setForm(j, e.target.value)}>
            {FORMS.map(f => <option key={f} value={f}>{t(`transition_type_${f}`)}</option>)}
          </select>
        </div>
      )}
      {reverseJoint(arcs, j) && (
        <div className="form-field">
          <label>{t('reconnect_gap')}</label>
          <NumberInput min={0} step={1} value={value(allGaps[j])} placeholder={t('reconnect_arc_free')}
            onChange={e => setGap(j, e.target.value === '' ? null : e.target.value)} />
        </div>
      )}
    </div>
  )
  return (
    <div className="element-form reconnect-arcs">
      {arcs.map((a, i) => (
        <div key={i}>
          {ramp(i)}
          <div className="reconnect-arc">
            <div className="row reconnect-arc-head">
              <strong className="grow">
                {fill('reconnect_arc', { i: String(i + 1) })}{' – '}{t(arcSign(a) < 0 ? 'reconnect_arc_left' : 'reconnect_arc_right')}
              </strong>
              <button type="button" className="ui-btn ui-btn-small" title={t('reconnect_arc_turn_over_hint')} onClick={() => turnOver(i)}>
                {t('reconnect_arc_turn_over')}
              </button>
              {n > 1 && (
                <button type="button" className="ui-btn ui-btn-small" onClick={() => remove(i)}>{t('reconnect_arc_remove')}</button>
              )}
            </div>
            <div className="row">
              <div className="form-field grow">
                <label>{t('reconnect_r_min')}</label>
                <NumberInput step={10} value={value(a.rMin)} onChange={e => setArc(i, 'rMin', e.target.value)} />
              </div>
              <div className="form-field grow">
                <label>{t('reconnect_r_max')}</label>
                <NumberInput step={10} value={value(a.rMax)} onChange={e => setArc(i, 'rMax', e.target.value)} />
              </div>
            </div>
            <div className="form-field">
              <label>{t('reconnect_arc_cant')}</label>
              <NumberInput min={0} step={5} value={value(a.cant)} placeholder={t('reconnect_radius_auto')} onChange={optional(i, 'cant')} />
            </div>
            <div className="row">
              <div className="form-field grow">
                <label>{t('reconnect_arc_speed')}</label>
                <NumberInput min={0} step={10} value={value(a.speed)} placeholder={t('reconnect_arc_speed_all')} onChange={optional(i, 'speed')} />
              </div>
              <div className="form-field grow">
                <label>{t('reconnect_arc_uf')}</label>
                <NumberInput min={0} step={10} value={value(a.uf)} placeholder={t('reconnect_arc_uf_reg')} onChange={optional(i, 'uf')} />
              </div>
            </div>
            <div className="row">
              <div className="form-field grow">
                <label>{t('reconnect_arc_from')}</label>
                <NumberInput min={0} step={10} value={value(a.from)} placeholder={t('reconnect_arc_free')} onChange={optional(i, 'from')} />
              </div>
              <div className="form-field grow">
                <label>{t('reconnect_arc_to')}</label>
                <NumberInput min={0} step={10} value={value(a.to)} placeholder={t('reconnect_arc_free')} onChange={optional(i, 'to')} />
              </div>
            </div>
          </div>
        </div>
      ))}
      {ramp(n)}
      <p className="msg-hint msg-small">{t('reconnect_signs_hint')}</p>
      <p className="msg-hint msg-small">{t('reconnect_ramps_hint')}</p>
      {n < MAX_ARCS && (
        <button type="button" className="ui-btn ui-btn-block" onClick={add}>{t('reconnect_arc_add')}</button>
      )}
    </div>
  )
}
