import { NumberField, SelectField, Checkbox, Field } from '@rail-across/ui'
import { groupHeading, groupTracks, trackListLabel } from '@rail-across/core/track'
import { DEFAULT_CORRIDOR, OVERVIEW_SCALES, PAPER_HEIGHTS, PAPER_WIDTHS, SCALES, SCHEMATIC_SCALES } from '../model'
import { format } from '../model/text'

const scaleOptions = (scales, grouped) =>
  Object.keys(scales).map(k => ({ value: k, label: `1:${grouped ? Number(k).toLocaleString('de-DE') : k}` }))

/**
 * Which plan, at which scale, on which paper — its height, A4's or A3's, and
 * its width by the norm's n —, and how the sheets are laid: by the
 * kilometrage, along the route or north up, split with an overlap — the site
 * plan and the scaled overview alike —, or, for the schematic overview, along
 * which reference track and how far around it it reaches.
 * `o` holds the settings, `set(key, value)` changes one; `t` the plan's texts.
 */
export default function PlanSheetFields({ o, set, tracks, t }) {
  const drawn = tracks.filter(tr => (tr.elements ?? []).length > 0)
  const schematic = o.kind === 'schematic'
  const scale = schematic ? ['schematicScaleKey', scaleOptions(SCHEMATIC_SCALES, true)]
    : o.kind === 'overview' ? ['overviewScaleKey', scaleOptions(OVERVIEW_SCALES, true)]
      : ['scaleKey', scaleOptions(SCALES, false)]
  return (
    <div className="plan-fields">
      <SelectField label={t('plan_kind')} value={o.kind} onChange={v => set('kind', v)} options={[
        { value: 'site', label: t('plan_kind_site') },
        { value: 'overview', label: t('plan_kind_overview') },
        { value: 'schematic', label: t('plan_kind_schematic') },
      ]} />
      <SelectField label={t('plan_scale')} value={o[scale[0]]} onChange={v => set(scale[0], v)} options={scale[1]} />
      <SelectField label={t('plan_paper_height')} value={String(o.paperHeight)} onChange={v => set('paperHeight', Number(v))}
        options={PAPER_HEIGHTS.map(h => ({ value: String(h), label: t(`plan_paper_height_${h}`) }))} />
      <SelectField label={t('plan_paper_width')} value={String(o.paperN)} onChange={v => set('paperN', Number(v))}
        options={Object.entries(PAPER_WIDTHS).map(([n, w]) => ({ value: n, label: format(t(n === '3' ? 'plan_paper_width_a2' : 'plan_paper_width_n'), { n, w }) }))} />
      {schematic ? (
        <Field label={t('plan_reference_track')}>
          <select value={o.leadTrackId} onChange={e => set('leadTrackId', e.target.value)}>
            <option value="">{t('plan_lead_auto')}</option>
            {groupTracks(drawn).map(group => (
              <optgroup key={group.key} label={groupHeading(t, group)}>
                {group.tracks.map(tr => <option key={tr.id} value={tr.id}>{trackListLabel(tr)}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
      ) : (
        <SelectField label={t('plan_orientation')} value={o.mode} onChange={v => set('mode', v)} hint={t('plan_orientation_hint')} options={[
          { value: 'route', label: t('plan_orientation_route') },
          { value: 'north', label: t('plan_orientation_north') },
        ]} />
      )}
      {schematic ? (
        <NumberField label={t('plan_corridor')} min="20" step="50" value={o.corridor}
          onChange={v => set('corridor', Math.max(20, v || DEFAULT_CORRIDOR))} />
      ) : (
        <>
          <Checkbox label={t('plan_split')} checked={o.split} onChange={v => set('split', v)} />
          {o.split && (
            <NumberField label={t('plan_overlap')} min="0" step="10" value={o.overlap}
              onChange={v => set('overlap', Math.max(0, v || 0))} />
          )}
        </>
      )}
    </div>
  )
}
