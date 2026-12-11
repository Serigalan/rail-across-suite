import { useI18n } from '../../../locales/i18nContext'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import { SIDES, transitionOnly } from './adjustAsk'

/**
 * "Angrenzende Elemente anpassen" (Bestehende Elemente neu verbinden):
 * switched on (`on`, `onToggle`), the arc before the stretch and the one
 * after it — where they are arcs of no switch — take a radius within the range
 * given here (min = max holds it) and a length of their own, their outer end
 * staying; a transition leading into one from the far side changes its length
 * with it (optimizer/…/reconnect_adjust.rs). A straight beside the stretch
 * stays on its line. `values`: per side {rMin, rMax}.
 */
export default function AdjustFields({ range, values, onChange }) {
  const { t, fill, num } = useI18n()
  const sides = SIDES.filter(side => range?.[side]?.adjustable)
  // Between two straights the curves beyond them turn the straights.
  const straights = !!range?.straights
  const set = (side, key, value) => onChange({ ...values, [side]: { ...values?.[side], [key]: value } })
  return (
    <FormSection title={t('reconnect_adjust_section')}>
      {sides.length === 0 ? <p className="msg-small">{t(straights ? 'reconnect_adjust_none_straights' : 'reconnect_adjust_none')}</p> : (
        <>
          <p className="msg-hint msg-small">{t(straights ? 'reconnect_adjust_hint_straights' : 'reconnect_adjust_hint')}</p>
          {sides.map(side => {
            const can = range[side].adjustable
            const on = !!values?.[side]?.on
            const mode = transitionOnly(can) ? values?.[side]?.mode ?? 'arc' : 'arc'
            return (
              <div key={side} className="reconnect-adjust-side">
                <label className="transition-curve-row">
                  <input type="checkbox" checked={on} onChange={e => set(side, 'on', e.target.checked)} />
                  <span>{fill(`reconnect_adjust_${straights ? 'line_' : ''}${side}`, { r: num(can.radius, { digits: 0, unit: 'm' }) })}</span>
                </label>
                {on && !straights && <p className="msg-small">{t(can.transition != null ? `reconnect_adjust_ramp_${side}` : 'reconnect_adjust_no_ramp')}</p>}
                {on && transitionOnly(can) && (
                  <div className="form-field">
                    <label>{t('reconnect_adjust_mode')}</label>
                    <select value={mode} onChange={e => set(side, 'mode', e.target.value)}>
                      <option value="arc">{t('reconnect_adjust_mode_arc')}</option>
                      <option value="transition">{t(straights ? 'reconnect_adjust_mode_transition_line' : 'reconnect_adjust_mode_transition')}</option>
                    </select>
                  </div>
                )}
                {on && mode === 'arc' && (
                  <>
                    <div className="form-field">
                      <label>{t('reconnect_r_min')}</label>
                      <NumberInput min={1} step={10} value={values?.[side]?.rMin ?? ''} onChange={e => set(side, 'rMin', e.target.value)} />
                    </div>
                    <div className="form-field">
                      <label>{t('reconnect_r_max')}</label>
                      <NumberInput min={1} step={10} value={values?.[side]?.rMax ?? ''} onChange={e => set(side, 'rMax', e.target.value)} />
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </>
      )}
    </FormSection>
  )
}

/** What became of the neighbours adjusted (`info.adjusted`): per side its radius, its arc's length, its far transition's and the one to the straight. */
export function AdjustedFound({ adjusted }) {
  const { fill, num } = useI18n()
  if (!Array.isArray(adjusted)) return null
  const m = (l) => num(l, { digits: 2, unit: 'm' })
  return (
    <ul className="reconnect-arcs-found">
      {SIDES.map((side, k) => {
        const a = adjusted[k]
        if (!a) return null
        const ramp = a.transition != null ? fill('reconnect_adjusted_ramp', { l: m(a.transition) }) : ''
        const inner = a.inner != null ? fill('reconnect_adjusted_inner', { l: m(a.inner) }) : ''
        return (
          <li key={side} className="msg-small">
            {fill(`reconnect_adjusted_${side}`, { r: num(a.radius, { digits: 0, unit: 'm' }), l: m(a.length ?? 0) })}{ramp}{inner}
          </li>
        )
      })}
    </ul>
  )
}
