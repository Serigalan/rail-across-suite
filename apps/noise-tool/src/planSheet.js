import { PRIO, STYLE, circlePath, path, text } from '@rail-across/plan'
import { USE_COLORS } from './model/look.js'

/**
 * What the Noise-Tool draws of its own on a sheet of the suite's plan export
 * (@rail-across/plan): every receiver where it stands, a dot in its use's
 * colour, its name beside it and, once the study is computed, its levels by
 * day and by night. A receiver in another plane than the tracks' is not
 * drawn: the sheet is laid in theirs.
 */

/** Sizes on the page [mm]. */
const SIZE = { dot: 1.1, name: 2.0, gap: 1.8 }

/** What can be shown, keyed as `draw` reads it: [key, label key]. */
export const NOISE_CONTENT = [
  ['receivers', 'section_receivers'],
  ['levels', 'plan_levels'],
]

/** A level as the plan writes it: one decimal, the language's comma. */
const level = (v, comma) => (v == null ? '—' : v.toFixed(1).replace('.', comma ? ',' : '.'))

/**
 * The plan export's `extra`: what can be shown, and the drawing of what is
 * on. `epsg` the tracks' plane, `levels` the study's by receiver (a Map), or
 * none; `name(r)` a receiver's name.
 */
export function noisePlanExtra(domain, { epsg, levels, name, t }) {
  return {
    content: NOISE_CONTENT.map(([key, labelKey]) => ({ key, label: t(labelKey) })),
    draw: (shown) => (ctx) => {
      if (!shown.receivers) return []
      return domain.collections.receivers.flatMap(r => {
        if (r.position?.length < 2 || (epsg && r.epsg && Number(r.epsg) !== Number(epsg))) return []
        const [x, y] = ctx.toPage(r.position[0], r.position[1])
        const lv = shown.levels ? levels?.get(r.id) : null
        const parts = [{ t: name(r) }]
        if (lv && !lv.error) parts.push({ t: `  ${t('period_day')} ${level(lv.day, ctx.comma)} · ${t('period_night')} ${level(lv.night, ctx.comma)} dB(A)` })
        return [
          path(circlePath(x, y, SIZE.dot), { width: STYLE.mainTick, fill: USE_COLORS[r.use] ?? STYLE.ink }),
          text(x + SIZE.dot + SIZE.gap, y + SIZE.name * 0.35, parts, { size: SIZE.name, prio: PRIO.switch }),
        ]
      })
    },
  }
}
