import { useI18n } from '../../../locales/i18nContext'

/**
 * What the arcs laid between two straights came to: per arc its radius, cant,
 * speed, length and the stretch of the old axis it lies on — marked where it
 * misses the stretch asked for, is shorter than the rules allow or does not
 * permit its speed —, per joint the transition's length and the shortest it
 * might have been; between reverse arcs the transition out, the straight
 * between and the transition in. Radii signed as the arcs turn.
 */
export default function ArcsFound({ info }) {
  const { t, fill, num } = useI18n()
  const n = info.arcs.length
  const ramp = (j) => {
    const tr = info.transitions?.[j]
    if (!tr) return null
    const label = j === 0 ? t('reconnect_ramp_first') : j === n ? t('reconnect_ramp_last')
      : fill('reconnect_ramp_between', { a: String(j), b: String(j + 1) })
    if (tr.gap != null) {
      const piece = (l, s) => (l > 0 ? fill('reconnect_reverse_ramp', { l: num(l, { digits: 2, unit: 'm' }), s: num(s ?? l, { digits: 2, unit: 'm' }) })
        : t('reconnect_ramp_none'))
      return (
        <li key={`t${j}`} className="msg-small">
          {fill('reconnect_reverse_found', {
            label, form: t(`transition_type_${tr.form ?? 'clothoid'}`),
            out: piece(tr.length, tr.shortest), g: num(tr.gap, { digits: 2, unit: 'm' }), in: piece(tr.lengthIn, tr.shortestIn),
          })}
          {tr.scissor != null && ` – ${fill('reconnect_scissor_found', { h: num(tr.scissor, { digits: 0, unit: 'mm' }) })}`}
        </li>
      )
    }
    return (
      <li key={`t${j}`} className="msg-small">
        {tr.length > 0
          ? fill('reconnect_ramp_found', {
            label, form: t(`transition_type_${tr.form ?? 'clothoid'}`),
            l: num(tr.length, { digits: 2, unit: 'm' }), s: num(tr.shortest ?? tr.length, { digits: 2, unit: 'm' }),
          })
          : `${label}: ${t('reconnect_ramp_none')}`}
      </li>
    )
  }
  return (
    <ul className="reconnect-arcs-found">
      {info.arcs.flatMap((a, i) => [
        ramp(i),
        <li key={`a${i}`} className={a.kept && a.long ? '' : 'msg-error'}>
          {fill('reconnect_arc_found', {
            i: String(i + 1), r: num(a.radius, { digits: 0, unit: 'm' }), u: num(a.cant, { digits: 0, unit: 'mm' }),
            v: num(a.speed, { digits: 0, unit: 'km/h' }),
            l: num(a.length, { digits: 1, unit: 'm' }), from: num(a.from, { digits: 1 }), to: num(a.to, { digits: 1 }),
          })}
          {!a.kept && ` – ${t('reconnect_arc_outside')}`}
          {!a.long && ` – ${t('reconnect_arc_short')}`}
        </li>,
      ])}
      {ramp(n)}
    </ul>
  )
}
