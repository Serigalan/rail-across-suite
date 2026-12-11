import { Field, NumberField, TextField } from '@rail-across/ui'
import { InfoTip } from '@rail-across/ui'
import { BRAND_LOGO_HEIGHT, PARTIES, STAFF } from '../model'
import { format } from '../model/text'
import { fileToLogo } from './logoImage'

/** Longest side of a location sketch image [px] — it fills a box of 13 × 4 cm. */
const SKETCH_PX = 1600

/** The staff rows the simple title block has room for. */
const SIMPLE_STAFF = ['drawn', 'checked']

/**
 * Editing of the title block: plan title, parties with logo and address,
 * sketch, staff. `simple`: only what the simple title block states besides the
 * plan itself — its head (the suite's, or an own name and logo), its three rows of content (`presets`
 * shown where a row is left empty), who drew and who checked it. `t` the plan's texts.
 */
export default function PlanHeaderFields({ header, onChange, onError, simple = false, presets = [], t }) {
  const setParty = (key, patch) => onChange({
    ...header, parties: { ...header.parties, [key]: { ...header.parties[key], ...patch } },
  })
  const setStaff = (key, patch) => onChange({
    ...header, staff: { ...header.staff, [key]: { ...header.staff[key], ...patch } },
  })

  const pickImage = async (file, apply, maxPx) => {
    if (!file) return
    try {
      apply(await fileToLogo(file, maxPx))
    } catch {
      onError?.(t('plan_logo_failed'))
    }
  }
  const field = (key, labelKey, placeholder) => (
    <TextField label={t(labelKey)} value={header[key]} placeholder={placeholder}
      onChange={v => onChange({ ...header, [key]: v })} />
  )

  const staffRows = STAFF.filter(({ key }) => !simple || SIMPLE_STAFF.includes(key)).map(({ key, labelKey }) => (
    <Field key={key} label={t(labelKey)}>
      <span className="plan-row">
        {/* The browser's calendar; the plan writes the day in the language's own form. */}
        <input type="date" className="plan-date-input" value={header.staff[key].date}
          title={t('plan_staff_date')}
          onChange={e => setStaff(key, { date: e.target.value })} />
        <input type="text" value={header.staff[key].name}
          placeholder={t('plan_staff_name')}
          onChange={e => setStaff(key, { name: e.target.value })} />
      </span>
    </Field>
  ))

  // The compact block's head: the suite's name and mark, or an own name and logo.
  const brand = header.brand ?? { name: '', logo: null }
  const mm = (v) => String(Math.round(v * 10) / 10).replace('.', t('plan_decimal'))
  const setBrand = (patch) => onChange({ ...header, brand: { ...brand, ...patch } })
  const brandFields = (
    <div className="plan-party">
      {/* With an own logo the name can be left out: the logo alone in the head. */}
      <TextField label={t('plan_brand_name')} value={brand.name} disabled={!!(brand.logo && brand.noName)}
        placeholder={t(brand.logo ? 'plan_brand_hint_logo' : 'plan_brand_hint')}
        onChange={v => setBrand({ name: v })} />
      {brand.logo && (
        <label className="ui-check">
          <input type="checkbox" checked={!!brand.noName} onChange={e => setBrand({ noName: e.target.checked })} />
          <span>{t('plan_brand_no_name')}</span>
        </label>
      )}
      <div className="plan-row">
        {brand.logo && <img src={brand.logo.dataUrl} alt="" className="plan-logo-thumb" />}
        <label className="ui-btn ui-btn-small">
          {brand.logo ? t('plan_logo_change') : t('plan_logo_add')}
          <input hidden type="file" accept="image/*"
            onChange={e => { pickImage(e.target.files?.[0], logo => setBrand({ logo })); e.target.value = '' }} />
        </label>
        {brand.logo && (
          <button type="button" className="ui-btn ui-btn-small" onClick={() => setBrand({ logo: null })}>
            {t('plan_logo_remove')}
          </button>
        )}
      </div>
      {/* Its height; the width follows from the logo's own proportions. */}
      {brand.logo && (
        <NumberField label={<>{t('plan_logo_height')}<InfoTip text={format(t('plan_logo_height_hint'), {
          h: mm(BRAND_LOGO_HEIGHT.standard), min: mm(BRAND_LOGO_HEIGHT.min), max: mm(BRAND_LOGO_HEIGHT.max),
        })} /></>}
          value={brand.logoHeight ?? ''} min={BRAND_LOGO_HEIGHT.min} max={BRAND_LOGO_HEIGHT.max} step={0.5}
          placeholder={mm(BRAND_LOGO_HEIGHT.standard)}
          onChange={v => setBrand({ logoHeight: v })} />
      )}
    </div>
  )

  // The compact block's three rows of content: free text, an empty row its preset (shown greyed).
  const lines = header.lines ?? ['', '', '']
  const lineFields = (
    <div className="plan-party">
      <span className="plan-label">{t('plan_lines')}<InfoTip text={t('plan_lines_hint')} /></span>
      {[0, 1, 2].map(k => (
        <TextField key={k} label={t(`plan_line_${k + 1}`)} value={lines[k] ?? ''} placeholder={presets[k] ?? ''}
          onChange={v => onChange({ ...header, lines: lines.map((l, j) => (j === k ? v : l)) })} />
      ))}
    </div>
  )

  // The reference systems' EPSG codes, on or off.
  const epsgField = (
    <label className="ui-check">
      <input type="checkbox" checked={header.showEpsg !== false} onChange={e => onChange({ ...header, showEpsg: e.target.checked })} />
      <span>{t('plan_show_epsg')}</span>
    </label>
  )

  if (simple) return <>{brandFields}{lineFields}{staffRows}{epsgField}</>

  return (
    <>
      {field('range', 'plan_range', t('plan_range_hint'))}
      {field('subtitle', 'plan_subtitle')}
      {field('code', 'plan_code')}

      {PARTIES.map(({ key, labelKey }) => {
        const party = header.parties[key]
        return (
          <div className="plan-party" key={key}>
            <Field label={t(labelKey)}>
              <textarea rows={4} value={party.address} placeholder={t('plan_address_hint')}
                onChange={e => setParty(key, { address: e.target.value })} />
            </Field>
            <div className="plan-row">
              {party.logo && <img src={party.logo.dataUrl} alt="" className="plan-logo-thumb" />}
              <label className="ui-btn ui-btn-small">
                {party.logo ? t('plan_logo_change') : t('plan_logo_add')}
                <input hidden type="file" accept="image/*"
                  onChange={e => { pickImage(e.target.files?.[0], logo => setParty(key, { logo })); e.target.value = '' }} />
              </label>
              {party.logo && (
                <button type="button" className="ui-btn ui-btn-small" onClick={() => setParty(key, { logo: null })}>
                  {t('plan_logo_remove')}
                </button>
              )}
            </div>
            {/* The lines are drawn only under a column that names someone. */}
            <label className="ui-check">
              <input type="checkbox" checked={party.signs}
                onChange={e => setParty(key, { signs: e.target.checked })} />
              <span>{t('plan_party_signs')}</span>
            </label>
          </div>
        )
      })}

      <div className="plan-party">
        <span className="plan-label">{t('plan_sketch')}{!header.sketch && <InfoTip text={t('plan_sketch_auto')} />}</span>
        <div className="plan-row">
          {header.sketch && <img src={header.sketch.dataUrl} alt="" className="plan-sketch-thumb" />}
          <label className="ui-btn ui-btn-small">
            {t('plan_sketch_add')}
            <input hidden type="file" accept="image/*"
              onChange={e => { pickImage(e.target.files?.[0], sketch => onChange({ ...header, sketch }), SKETCH_PX); e.target.value = '' }} />
          </label>
          {header.sketch && (
            <button type="button" className="ui-btn ui-btn-small" onClick={() => onChange({ ...header, sketch: null })}>
              {t('plan_sketch_remove')}
            </button>
          )}
        </div>
      </div>

      {staffRows}
      {epsgField}
    </>
  )
}
