import { Checkbox, Field, Message, Section, SelectField } from '@rail-across/ui'
import { BACKGROUNDS } from '../model'
import { format } from '../model/text'

const CONTENT_KEYS = [
  ['mainPoints', 'plan_show_main'],
  ['kilometrage', 'plan_show_km'],
  ['labels',     'plan_show_labels'],
  ['switches',   'plan_show_switches'],
  ['trackNames', 'plan_show_names'],
  ['speeds',     'plan_show_speeds'],
]

/** What the scaled overview can show besides the tracks: no design values. */
const OVERVIEW_CONTENT_KEYS = [
  ['trackNames', 'plan_show_names'],
  ['speeds',     'plan_show_speeds'],
]

/** What the schematic overview can show, keyed as buildSchematicPlan reads it. */
const SCHEMATIC_CONTENT_KEYS = [
  ['km',         'plan_km_marks'],
  ['switches',   'plan_show_switches'],
  ['trackNames', 'plan_show_names'],
  ['platforms',  'plan_show_platforms'],
]

/**
 * What the plan shows, and over which backdrop; below the tracks' own what the
 * tool draws of its own (`extra`: [{ key, label }], kept in `o.extra`) on the
 * site plan and the scaled overview. `t` the plan's texts.
 */
export default function PlanContentSection({ o, set, noKm, extra = [], t }) {
  const schematic = o.kind === 'schematic'
  const [field, keys] = schematic ? ['schematicShow', SCHEMATIC_CONTENT_KEYS]
    : o.kind === 'overview' ? ['overviewShow', OVERVIEW_CONTENT_KEYS] : ['show', CONTENT_KEYS]
  const shown = o[field]
  return (
    <Section title={t('plan_content')}>
      <div className="plan-fields">
        {keys.map(([key, labelKey]) => (
          <Checkbox key={key} label={t(labelKey)} checked={shown[key]}
            onChange={v => set(field, { ...shown, [key]: v })} />
        ))}
        {!schematic && (
          <SelectField label={t('plan_km_marks')} value={o.kmMarks} onChange={v => set('kmMarks', v)}
            options={['none', 'km', 'half', 'hecto'].map(k => ({ value: k, label: t(`plan_km_marks_${k}`) }))} />
        )}
        {!schematic && extra.map(({ key, label }) => (
          <Checkbox key={key} label={label} checked={o.extra?.[key] ?? true}
            onChange={v => set('extra', { ...o.extra, [key]: v })} />
        ))}
        {o.kind === 'overview' && <p className="plan-hint">{t('plan_overview_hint')}</p>}
        {(schematic ? shown.km : shown.kilometrage || o.kmMarks !== 'none') && noKm && (
          <Message tone="warn">{t(schematic ? 'plan_schematic_km_missing' : 'plan_km_missing')}</Message>
        )}
        {!schematic && (
          <SelectField label={t('plan_background')} value={o.background} onChange={v => set('background', v)}
            options={BACKGROUNDS.map(b => ({ value: b.key, label: t(b.labelKey) }))} />
        )}
        {!schematic && o.background === 'vector' && (
          <Checkbox label={t('plan_vector_rails')} checked={o.vectorRails ?? true} onChange={v => set('vectorRails', v)} />
        )}
        {/* Lighter, so the tracks stand out against it. */}
        {!schematic && o.background !== 'none' && (
          <Field label={format(t('plan_background_lighten'), { n: o.backgroundLighten ?? 0 })}>
            <input type="range" min={0} max={90} step={10} value={o.backgroundLighten ?? 0}
              aria-label={t('plan_background_lighten_short')}
              onChange={e => set('backgroundLighten', Number(e.target.value))} />
          </Field>
        )}
      </div>
    </Section>
  )
}
