import { PARTIES, STAFF, todayIso } from './planHeader'
import { findBasemap } from '@rail-across/basemaps'
import { DEFAULT_HEIGHT_EPSG, heightDatumLabel, planeRuns, STATUSES } from '@rail-across/core/track'
import { withStationTexts } from '@rail-across/core/document'
import { OVERVIEW_SCALES, PAPER_FORMATS, SCALES, TITLE_COLUMN_MM } from './planExport'
import { compactBlockBox } from './planTitleBlock'
import { planSheets } from './planLayout'
import { buildPlan } from './planModel'
import { format, formatNumber } from './text'
import { buildSchematicPlan, SCHEMATIC_SCALES } from './planSchematicPlan'
import { fetchBasemapImage } from './rasterBasemap'
import { tileLoader, vectorBasemapItems } from './vectorBasemap'
import { sketchLines } from './planSketch'

// From the settings of the plan dialog and a project to the plan model —
// the layout, the title block's fields and the basemaps, apart from the
// dialog that collects the settings (R5.5).

/**
 * Backdrops a plan can be drawn over. A plain map is the safe default; an
 * aerial one carries far more ink of its own, so it is faded further to keep
 * the black linework on top of it readable.
 */
export const BACKGROUNDS = [
  { key: 'none',   labelKey: 'plan_background_none' },
  // OpenFreeMap's vector tiles drawn as lines and areas of the plan (vectorBasemap.js).
  { key: 'vector', labelKey: 'plan_background_vector', vector: true, attributionKey: 'plan_attribution_osm' },
  { key: 'map',    labelKey: 'plan_background_map',    basemap: 'positron',  opacity: 0.4, attributionKey: 'plan_attribution_osm' },
  { key: 'aerial', labelKey: 'plan_background_aerial', basemap: 'satellite', opacity: 0.6, attributionKey: 'plan_attribution_aerial' },
]

/** A date the calendar gave (yyyy-mm-dd) as the plan states it; anything else as typed. */
export function planDate(value, language) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!m) return value ?? ''
  return language === 'en' ? `${m[3]}/${m[2]}/${m[1]}` : `${m[3]}.${m[2]}.${m[1]}`
}

/**
 * Who drew and checked the plan, dated. Without an entry the plan is drawn
 * today, by whoever created the project.
 */
function staffRow(header, key, { creator, language }) {
  return {
    date: planDate(header.staff[key].date || (key === 'drawn' ? todayIso() : ''), language),
    name: header.staff[key].name || (key === 'drawn' ? creator ?? '' : ''),
  }
}

/** What the simple title block reads: kind, scale, content, who drew and checked it, EPSG and paper. */
function simpleBlockFields(header, plan, { t, ...ctx }) {
  return {
    ...plan,
    labels: {
      kind: t('plan_block_kind'), scale: t('plan_block_scale'), content: t('plan_block_content'),
      epsg: t('plan_block_epsg'), format: t('plan_block_format'),
    },
    staff: [['drawn', 'plan_staff_drawn_short'], ['checked', 'plan_staff_checked_short']]
      .map(([key, labelKey]) => ({ label: t(labelKey), ...staffRow(header, key, ctx) })),
    dateHeader: t('plan_staff_date'),
    nameHeader: t('plan_staff_name'),
    brand: header.brand,
    // Without the EPSG code the row says nothing.
    ...(header.showEpsg === false ? { epsg: null } : {}),
  }
}

/**
 * What the detailed title block reads on top of the title. Without an image
 * of its own the location sketch draws the network.
 */
function fullBlockFields(header, plan, tracks, { t, ...ctx }) {
  return {
    full: true,
    // Without a plan title of its own the third title line names the plan kind.
    subtitle: header.subtitle || plan.kind,
    range: header.range,
    // The cell above the code states the scale; a schematic plan has none.
    scale: plan.scale === '-' ? '-' : `M ${plan.scale}`,
    code: header.code,
    // The fields below the planner name the reference systems and the paper,
    // so the cells at the foot beside the sheet number stay free.
    // Without the EPSG codes the paper alone.
    systems: [
      ...(header.showEpsg === false ? [] : [
        [t('plan_system_position'), plan.epsg === '-' ? '-' : `EPSG ${plan.epsg}`],
        [t('plan_system_height'), `EPSG ${plan.heightEpsg}`],
      ]),
      [t('plan_system_format'), plan.format],
    ],
    footer: [[], [plan.lines[0]], []],
    sketchImage: header.sketch,
    sketch: header.sketch ? null : sketchLines(tracks),
    sketchCaption: t('plan_sketch_caption'),
    parties: PARTIES.map(({ key, labelKey }) => {
      const party = header.parties[key]
      const lines = party.address.split('\n').map(l => l.trim()).filter(Boolean)
      // Lines to sign on only under a column that names someone.
      return { label: `${t(labelKey)}:`, lines, logo: party.logo, signs: party.signs && (lines.length > 0 || !!party.logo) }
    }),
    staff: STAFF.map(({ key, labelKey }) => ({ label: t(labelKey), ...staffRow(header, key, ctx) })),
    dateCaption: t('plan_place_date'),
    signCaption: t('plan_signature'),
    dateHeader: t('plan_staff_date'),
    nameHeader: t('plan_staff_name'),
  }
}

/**
 * The title block for a plan. Both blocks state the same: plan kind, scale,
 * sheet and what else `lines` holds, reference system and paper, who drew and
 * checked it — the detailed one adds parties, sketch and signatures.
 */
export function titleBlockOf({ legend, kind, scale, lines }, { project, header, paperKey, t, language }) {
  const tracks = project.tracks ?? []
  const zone = tracks.find(tr => tr.epsg)?.epsg ?? null
  const [w, h] = PAPER_FORMATS[paperKey]
  const plan = {
    kind, scale, lines,
    epsg: zone ? String(zone) : '-',
    heightEpsg: String(tracks.find(tr => tr.heightEpsg)?.heightEpsg ?? DEFAULT_HEIGHT_EPSG),
    format: `${h} × ${w} mm`,
  }
  const ctx = { t, language, creator: project.creator }
  const full = header.style === 'full'
  // The compact block's three rows of content as the title block writes them, else as preset.
  const own = full ? [] : header.lines ?? []
  return {
    ...(full ? fullBlockFields(header, plan, tracks, ctx) : simpleBlockFields(header, plan, ctx)),
    title: own[0] || project.title || t('plan_default_title'),
    ...(full ? {} : { lines: [0, 1].map(k => own[k + 1] || lines?.[k] || '') }),
    legend,
  }
}

/**
 * The three rows of content the compact block presets, as a plan of `kind`
 * writes them: the project's title (bold), the sheet and its range, the
 * heights' datum — {i}, {n} and {range} filled in per sheet.
 */
export function compactLines(project, kind, t) {
  const title = project?.title || t('plan_default_title')
  if (kind === 'schematic') return [title, t('plan_sheet_of'), '']
  const heightEpsg = (project?.tracks ?? []).find(tr => tr.heightEpsg)?.heightEpsg
  return [title, `${t('plan_sheet_of')}  ·  {range}`, `${t('plan_field_heights')}: ${heightDatumLabel(heightEpsg ?? DEFAULT_HEIGHT_EPSG)}`]
}

/** The overview: the network as a strip along the kilometrage. */
export function assembleSchematic(record, o, { t, language }) {
  // The platforms' stations by name, as the plan writes them (decision 0006).
  const project = withStationTexts(record)
  const plan = buildSchematicPlan({
    tracks: project.tracks ?? [],
    switches: project.switches ?? [],
    platforms: project.platforms ?? [],
    kmLines: project.kmLines ?? [],
    leadTrackId: o.leadTrackId || null,
    paperKey: o.paperKey,
    scaleDen: SCHEMATIC_SCALES[o.schematicScaleKey],
    corridor: o.corridor,
    show: o.schematicShow,
    comma: language !== 'en',
    texts: {
      range: t('plan_km_range'),
      status: Object.fromEntries(STATUSES.map(s => [s, t(`status_${s}`)])),
    },
    // A schematic plan is to no scale, so its scale reads "-".
    titleBlock: titleBlockOf({
      legend: t('plan_schematic_legend'), kind: t('plan_kind_schematic_short'), scale: '-',
      lines: compactLines(project, 'schematic', t).slice(1),
    }, { project, header: o.header, paperKey: o.paperKey, t, language }),
  })
  return { plan, layout: { fits: plan.fits } }
}

/**
 * What the scaled overview draws: the tracks alone — no main points, no
 * design values, no turnouts with their stations —, their names and their
 * speeds where asked for.
 */
const OVERVIEW_SHOW = { mainPoints: false, labels: false, switches: false, kilometrage: false }

/**
 * The site plan — or, `o.kind` 'overview', the scaled overview of the tracks
 * alone at 1:5000 or 1:10000: sheets along the tracks, each with the basemap
 * of `o.background` fetched for it (`onProgress(i, n)` before each,
 * `onBasemapFailed` when one could not be had), and the model drawn onto them,
 * with what the tool draws of its own (`extras`, see buildPlan).
 */
export async function assembleSite(project, o, { t, language, onProgress, onBasemapFailed, extras = null, fetchImpl }) {
  const tracks = project.tracks ?? []
  const backdrop = BACKGROUNDS.find(b => b.key === o.background) ?? BACKGROUNDS[0]
  const overview = o.kind === 'overview'
  const scaleKey = overview ? o.overviewScaleKey : o.scaleKey
  const scaleDen = overview ? OVERVIEW_SCALES[scaleKey] : SCALES[scaleKey]
  const show = { ...(overview ? { ...o.overviewShow, ...OVERVIEW_SHOW } : o.show), kmMarks: o.kmMarks ?? 'none' }
  const [pageW, pageH] = PAPER_FORMATS[o.paperKey]
  const reserve = o.header.style === 'full' ? TITLE_COLUMN_MM : 0
  const kmLines = project.kmLines ?? []
  const keepClear = o.header.style === 'full' ? [] : [compactBlockBox(pageW, pageH)]
  const layout = planSheets({
    reserve,
    // The compact block lies over the drawing in its corner: the tracks keep clear of it.
    keepClear,
    tracks, kmLines, paperKey: o.paperKey, scaleDen, mode: o.mode,
    split: o.split, overlapM: o.overlap,
  })
  // Each sheet states its range: of kilometres, or of its track's stations where it lies along no kilometre line.
  const comma = language !== 'en'
  const kmOf = (m) => formatNumber(m / 1000, { digits: 3, comma })
  const sheets = layout.sheets.map(sheet => ({
    ...sheet,
    range: !sheet.axis ? ''
      : format(t(sheet.axis.own ? 'plan_sheet_km' : 'plan_sheet_station'), {
        from: kmOf(sheet.km[0]), to: kmOf(sheet.km[1]), track: sheet.axis.track?.name || t('plan_sheet_track'),
      }),
  }))

  const zone = tracks.find(tr => tr.epsg)?.epsg ?? null
  const kmRuns = zone ? kmLines.flatMap(line => planeRuns(line, zone) ?? []) : []
  const basemaps = []
  if (backdrop.basemap && zone) {
    const style = findBasemap(backdrop.basemap)?.style
    for (const [i, sheet] of sheets.entries()) {
      onProgress?.(i, sheets.length)
      try {
        basemaps.push(await fetchBasemapImage({
          center: sheet.center, zone, pageW, pageH, scaleDen, rotDeg: sheet.rotDeg, style, reserve,
        }))
      } catch {
        basemaps.push(null)
        onBasemapFailed?.()
      }
    }
  }
  // The vector backdrop: each sheet's buildings, rivers and roads as items under the tracks.
  // How much lighter the backdrop is drawn, so the tracks stand out: 0 … 0.9.
  const lighten = Math.min(0.9, Math.max(0, (o.backgroundLighten ?? 0) / 100))
  const underlays = []
  if (backdrop.vector && zone) {
    const load = tileLoader(fetchImpl ?? ((...a) => fetch(...a)))
    let failed = false
    for (const [i, sheet] of sheets.entries()) {
      onProgress?.(i, sheets.length)
      try {
        underlays.push(await vectorBasemapItems({
          sheet, zone, scaleDen, pageW, pageH, reserve, load, language, lighten, rails: o.vectorRails ?? true,
        }))
      } catch {
        underlays.push([])
        if (!failed) onBasemapFailed?.()
        failed = true
      }
    }
  }

  const plan = buildPlan({
    tracks,
    switches: project.switches ?? [],
    kmLines: project.kmLines ?? [],
    endMarks: project.endMarks ?? [],
    sheets, kmRuns,
    paperKey: o.paperKey, scaleDen, show, basemaps, reserve, extras, keepClear, underlays,
    attribution: backdrop.attributionKey && zone ? t(backdrop.attributionKey) : '',
    basemapOpacity: (backdrop.opacity ?? 0.4) * (1 - lighten),
    comma,
    switchText: {
      plain: t('switch_code_plain'), ibw: t('switch_code_ibw'),
      abw: t('switch_code_abw'), abw_straight: t('switch_code_abw_straight'),
      sym: t('switch_code_sym'),
      rBranch: t('switch_r_sub_branch'), rMain: t('switch_r_sub_main'),
      cantException: t('switch_plan_cant_exception'),
    },
    titleBlock: titleBlockOf({
      // The overview has no line of its own above the block; the site plan the key to its abbreviations.
      legend: overview ? '' : t('plan_legend'),
      kind: t(overview ? 'plan_kind_overview_short' : 'plan_default_title'), scale: `1:${scaleKey}`,
      lines: compactLines(project, o.kind, t).slice(1),
    }, { project, header: o.header, paperKey: o.paperKey, t, language }),
  })
  return { plan, layout: { ...layout, sheets } }
}

/** The file name of a plan, without extension. */
export function planFileBase(project, o, t) {
  const base = (project.title || t('plan_default_title')).replace(/\s+/g, '_')
  if (o.kind === 'schematic') return `${base}_${t('plan_schematic_file')}_1-${o.schematicScaleKey}`
  if (o.kind === 'overview') return `${base}_${t('plan_overview_file')}_1-${o.overviewScaleKey}`
  return `${base}_1-${o.scaleKey}`
}
