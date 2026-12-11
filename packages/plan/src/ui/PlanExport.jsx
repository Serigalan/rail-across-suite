import { useState } from 'react'
import { BackIcon, Button, InfoTip, Message, Option, Section, SelectField } from '@rail-across/ui'
import { assembleSchematic, assembleSite, compactLines, DEFAULT_CORRIDOR, headerFilled, paperKeyOf, planFileBase, renderPdf, renderSvgPages } from '../model'
import { downloadBlob, downloadText } from './download'
import PlanContentSection from './PlanContentSection'
import PlanHeaderFields from './PlanHeaderFields'
import PlanSheetFields from './PlanSheetFields'
import { planTexts } from './texts'
import usePlanHeader from './usePlanHeader'

/** The settings a new dialog starts with. */
export const PLAN_DEFAULTS = {
  kind: 'site',               // 'site' | 'overview' (scaled, the tracks alone) | 'schematic'
  scaleKey: '1000',
  overviewScaleKey: '5000',
  overviewShow: { trackNames: true, speeds: true },
  schematicScaleKey: '10000',
  corridor: DEFAULT_CORRIDOR,
  schematicShow: { km: true, switches: true, trackNames: true, platforms: true },
  paperHeight: 297,           // the sheet's height [mm], PAPER_HEIGHTS
  paperN: 10,                 // its width by the norm's n, PAPER_WIDTHS
  mode: 'route',              // 'route' (along it, by the kilometrage) | 'north'
  leadTrackId: '',            // the schematic overview's reference track; '' the longest
  kmMarks: 'hecto',           // 'none' | 'km' | 'half' | 'hecto'
  split: true,
  overlap: 50,
  show: { mainPoints: true, labels: true, switches: true, trackNames: true, kilometrage: true, speeds: false },
  background: 'none',
  backgroundLighten: 0,       // how much lighter the backdrop is drawn [%], 0 … 90
  vectorRails: true,          // the vector map with its railways (black)
  extra: {},
}

/**
 * The plan export, the same in every tool of the infrastructure editor: which
 * plan on which paper, what it shows, the title block, and the preview and
 * the PDF (R5.5: the sheet settings, the content and the title block are
 * sections of their own; model/planAssemble turns them into the plan model).
 *
 * `record` is the project as the tool holds it — what is drawn. The title
 * block is the project's (`record.planHeader`), one for every tool, and every
 * tool may fill it in: `saveHeader(header)` keeps it in the project — false
 * where it could not —, without it the title block is only read. `onPreview({ plan, filenameBase })` shows
 * the preview (PlanPreview). What the tool draws of its own comes with
 * `extra`: { content: [{ key, label }] — what can be shown or not —,
 * draw(shown) → buildPlan's `extras`, or null } — `shown` which of the
 * content is on.
 * The title block's fields are a page of their own (`page` 'titleblock'),
 * opened from its section and left by its back link; the plan's settings stay
 * as they were.
 * `language` the suite's; `t` the tool's texts, asked for a key the plan's own
 * texts have not.
 */
export default function PlanExport({ record, saveHeader = null, onPreview, extra = null, language, t: appT }) {
  const { t, fill } = planTexts(language, appT)
  const [o, setO] = useState(PLAN_DEFAULTS)
  const set = (key, value) => setO(prev => ({ ...prev, [key]: value }))
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)   // { msg, error }
  const [page, setPage] = useState('plan')     // 'plan' | 'titleblock'
  const [header, changeHeader] = usePlanHeader(record?.planHeader ?? null, saveHeader,
    () => setStatus({ msg: t('plan_logo_failed'), error: true }))
  const onHeaderChange = saveHeader ? changeHeader : null

  const shownExtra = () => Object.fromEntries((extra?.content ?? []).map(({ key }) => [key, o.extra?.[key] ?? true]))

  const run = async (after) => {
    setBusy(true)
    setStatus({ msg: t('plan_busy'), error: false })
    try {
      // Let the busy state paint before the layout takes the thread.
      await new Promise(resolve => setTimeout(resolve, 30))
      if (!record?.tracks?.length) { setStatus({ msg: t('plan_no_tracks'), error: true }); return }
      const opts = { ...o, paperKey: paperKeyOf(o.paperHeight, o.paperN), header }
      const built = o.kind === 'schematic'
        ? assembleSchematic(record, opts, { t, language })
        : await assembleSite(record, opts, {
          t, language,
          extras: extra?.draw?.(shownExtra()) ?? null,
          onProgress: (i, n) => setStatus({ msg: fill('plan_background_busy', { i: i + 1, n }), error: false }),
          onBasemapFailed: () => setStatus({ msg: t('plan_background_failed'), error: false }),
        })
      await after(built.plan, planFileBase(record, opts, t))
      setStatus(built.layout.fits
        ? { msg: fill('plan_sheets_built', { n: built.plan.sheets.length }), error: false }
        : { msg: t({ schematic: 'plan_schematic_crowded', overview: 'plan_overview_overflow' }[o.kind] ?? 'plan_overflow'), error: true })
    } catch (err) {
      setStatus({ msg: `${t('plan_error')}: ${err.message}`, error: true })
    } finally {
      setBusy(false)
    }
  }

  const styleField = (
    <SelectField label={t('plan_titleblock_style')} value={header.style}
      onChange={v => onHeaderChange?.({ ...header, style: v })} disabled={!onHeaderChange} options={[
        { value: 'compact', label: t('plan_titleblock_compact') },
        { value: 'full', label: t('plan_titleblock_full') },
      ]} />
  )

  if (page === 'titleblock' && onHeaderChange) {
    return (
      <div className="plan-export">
        <button type="button" className="ui-back" onClick={() => setPage('plan')}><BackIcon size={16} />{t('plan_title_short')}</button>
        <h3 className="plan-page-title">{t('plan_titleblock')}</h3>
        <p className="plan-intro">{t('plan_titleblock_intro')}</p>
        <div className="plan-fields">
          {styleField}
          <PlanHeaderFields header={header} onChange={onHeaderChange} simple={header.style !== 'full'}
            presets={compactLines(record, o.kind, t)} t={t}
            onError={msg => setStatus({ msg, error: true })} />
        </div>
        {status?.error && <Message tone="error">{status.msg}</Message>}
        <Button variant="primary" block onClick={() => setPage('plan')}>{t('plan_titleblock_done')}</Button>
      </div>
    )
  }

  const filled = headerFilled(header)
  return (
    <div className="plan-export">
      <p className="plan-intro">{t('plan_intro_short')}<InfoTip text={t('plan_intro')} /></p>
      <PlanSheetFields o={o} set={set} tracks={record?.tracks ?? []} t={t} />
      <PlanContentSection o={o} set={set} noKm={(record?.kmLines ?? []).length === 0} extra={extra?.content} t={t} />
      <Section title={t('plan_titleblock')}>
        <div className="plan-fields">
          {styleField}
          {onHeaderChange
            ? <Option onClick={() => setPage('titleblock')} end={fill('plan_titleblock_filled', filled)}>{t('plan_titleblock_edit')}</Option>
            : <p className="plan-hint">{t('plan_titleblock_read_only')}</p>}
        </div>
      </Section>
      {status && <Message tone={status.error ? 'error' : 'info'}>{status.msg}</Message>}
      <Button variant="primary" block disabled={busy}
        onClick={() => run((plan, filenameBase) => onPreview?.({ plan, filenameBase }))}>
        {busy ? t('plan_busy') : t('plan_preview_btn')}
      </Button>
      <Button variant="primary" block disabled={busy}
        onClick={() => run(async (plan, filenameBase) => downloadBlob((await renderPdf(plan)).output('blob'), `${filenameBase}.pdf`))}>
        {t('plan_export_btn')}
      </Button>
      {/* Every sheet in one SVG, a page and a layer each, for Inkscape. */}
      <Button block disabled={busy}
        onClick={() => run((plan, filenameBase) => downloadText(renderSvgPages(plan, {
          sheet: (i) => fill('plan_svg_sheet', { i: i + 1, n: plan.sheets.length }),
          backdrop: t('plan_svg_backdrop'), plan: t('plan_svg_plan'),
        }), `${filenameBase}.svg`, 'image/svg+xml'))}>
        {t('plan_svg_btn')}
      </Button>
    </div>
  )
}
