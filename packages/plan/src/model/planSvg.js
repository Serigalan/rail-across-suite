/**
 * SVG backend for the plan model — the same primitives the PDF backend draws,
 * so the preview shows what gets printed. Millimetres are the user unit, and
 * the sheet states its physical size too, so the file opens at true scale in a
 * drawing program.
 *
 * The one convention to keep straight: `angle` in the model is
 * counter-clockwise positive (jsPDF), while SVG's rotate() turns clockwise —
 * hence the negation.
 */

import { isImageDataUrl } from './planImage'
import { inlineSvg, svgText } from './svgInline'

const SUB_SIZE = '75%'
const SUB_SHIFT = '-25%'

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

const num = (v) => (Math.round(v * 1000) / 1000).toString()

function pathData(d) {
  return d.map(c => {
    if (c[0] === 'Z') return 'Z'
    return `${c[0]} ${c.slice(1).map(num).join(' ')}`
  }).join(' ')
}

function renderPath(item) {
  const attrs = [
    `d="${pathData(item.d)}"`,
    `fill="${esc(item.fill ?? 'none')}"`,
    item.stroke ? `stroke="${esc(item.stroke)}" stroke-width="${num(item.width)}"` : 'stroke="none"',
    item.dash ? `stroke-dasharray="${item.dash.map(num).join(' ')}"` : '',
    item.opacity < 1 ? `opacity="${num(item.opacity)}"` : '',
  ].filter(Boolean)
  return `<path ${attrs.join(' ')}/>`
}

function renderText(item, ids) {
  const anchor = item.align === 'center' ? 'middle' : item.align === 'right' ? 'end' : 'start'
  const spans = item.parts.map(p => {
    const attrs = []
    if (p.sub) attrs.push(`font-size="${SUB_SIZE}"`, `baseline-shift="${SUB_SHIFT}"`)
    if (p.color) attrs.push(`fill="${esc(p.color)}"`)
    return attrs.length ? `<tspan ${attrs.join(' ')}>${esc(p.t)}</tspan>` : esc(p.t)
  }).join('')
  // xml:space keeps the spacing the model set: SVG folds repeated spaces by
  // default, which would silently undo the gaps around a separator that the PDF
  // backend, measuring glyph by glyph, does honour.
  // A halo is the text's own stroke, painted under its fill.
  const halo = item.halo
    ? ` stroke="${esc(item.halo.color)}" stroke-width="${num(2 * item.halo.width)}" stroke-linejoin="round" paint-order="stroke"`
    : ''
  const common = `font-size="${num(item.size)}" fill="${esc(item.color)}"${item.bold ? ' font-weight="bold"' : ''}${halo} xml:space="preserve"`

  // A label with a path is set along it — this is what SVG's textPath is for.
  if (item.path?.length > 1) {
    const id = `tp${ids.next++}`
    const d = item.path.map(([x, y], i) => `${i ? 'L' : 'M'} ${num(x)} ${num(y)}`).join(' ')
    const start = item.align === 'center' ? '50%' : item.align === 'right' ? '100%' : '0%'
    return `<path id="${id}" d="${d}" fill="none" stroke="none"/>`
      + `<text ${common}><textPath href="#${id}" startOffset="${start}"`
      + ` text-anchor="${anchor}">${spans}</textPath></text>`
  }

  const rotate = item.angle
    ? ` transform="rotate(${num(-item.angle)} ${num(item.x)} ${num(item.y)})"`
    : ''
  return `<text x="${num(item.x)}" y="${num(item.y)}" ${common}`
    + ` text-anchor="${anchor}"${rotate}>${spans}</text>`
}

/**
 * An image. One that brings its own SVG markup (the suite's logo) is set as
 * that SVG, nested at its place; an uploaded SVG logo too where `ids.inline`
 * asks for it (the files, not the preview in the page), cleaned first
 * (svgInline.js) — so a drawing program opens either as the drawing it is.
 * Anything else, and an SVG that cannot be cleaned, is the image of its data.
 */
function renderImage(item, ids) {
  const place = ` x="${num(item.x)}" y="${num(item.y)}" width="${num(item.w)}" height="${num(item.h)}"`
    + (item.opacity < 1 ? ` opacity="${num(item.opacity)}"` : '')
  if (item.svg && item.markup) {
    return item.markup.replace(/^<svg\b([^>]*?)\s+width="[^"]*"\s+height="[^"]*"/, `<svg$1${place}`)
  }
  if (item.svg && ids.inline) {
    const nested = inlineSvg(svgText(item.dataUrl), item, `logo${ids.next++}`)
    if (nested) return nested
  }
  // Only a picture's data URL becomes one: anything else could leave the attribute (planImage.js).
  if (!isImageDataUrl(item.dataUrl)) return ''
  return `<image href="${esc(item.dataUrl)}"${place}/>`
}

function renderItems(items, ids, inkscape = null) {
  return items.map(item => {
    if (item.type === 'path')  return renderPath(item)
    if (item.type === 'text')  return renderText(item, ids)
    if (item.type === 'image') return renderImage(item, ids)
    if (item.type === 'group') {
      const id = `clip${ids.next++}`
      const { x, y, w, h, cut = [] } = item.clip
      // The area with its cut-outs as holes (even-odd).
      const rect = (r) => `M${num(r.x)} ${num(r.y)}h${num(r.w)}v${num(r.h)}h${num(-r.w)}Z`
      const shape = cut.length
        ? `<path d="${[{ x, y, w, h }, ...cut].map(rect).join('')}" clip-rule="evenodd"/>`
        : `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"/>`
      // For Inkscape the backdrop and the plan drawn over it as two named groups, to lock or hide one.
      const inner = inkscape
        ? [['backdrop', inkscape.backdrop], ['plan', inkscape.plan]].map(([role, label]) => {
          const part = item.items.filter(i => (i.role === 'backdrop') === (role === 'backdrop'))
          return part.length ? `<g inkscape:label="${esc(label)}">${renderItems(part, ids)}</g>` : ''
        }).join('')
        : renderItems(item.items, ids)
      return `<clipPath id="${id}">${shape}</clipPath>`
        + `<g clip-path="url(#${id})">${inner}</g>`
    }
    return ''
  }).join('')
}

/**
 * One sheet as an SVG document.
 * @param {object} plan   from buildPlan
 * @param {number} index  which sheet
 * @param {{ standalone?: boolean }} opts  standalone: the file — the XML header,
 *   an uploaded SVG logo set as an SVG (the preview in the page keeps its image)
 */
export function renderSvg(plan, index = 0, { standalone = false } = {}) {
  const { pageW, pageH } = plan
  const sheet = plan.sheets[index]
  const body = `<rect x="0" y="0" width="${pageW}" height="${pageH}" fill="#ffffff"/>`
    + renderItems(sheet.items, { next: 0, inline: standalone })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" version="1.1"`
    + ` width="${pageW}mm" height="${pageH}mm" viewBox="0 0 ${pageW} ${pageH}"`
    + ` font-family="Helvetica, Arial, sans-serif">${body}</svg>`
  return standalone ? `<?xml version="1.0" encoding="UTF-8"?>\n${svg}` : svg
}


/** The gap between two sheets in the SVG of all of them [mm]. */
const PAGE_GAP = 20

/**
 * All sheets as one SVG, as Inkscape (1.2 and later) opens a document of many
 * pages: one below the other, each an Inkscape page and a layer of its own,
 * named by `labels.sheet(i)`; inside, the backdrop and the plan drawn over it
 * as two named groups (`labels.backdrop`, `labels.plan`). Millimetres are the
 * unit, so it opens at true scale.
 *
 * The document itself is as large as one sheet: Inkscape takes its width,
 * height and viewBox for the first page, as it writes them itself; the sheets
 * after it lie below, outside the viewBox, where its pages place them.
 */
export function renderSvgPages(plan, labels = {}) {
  const { pageW, pageH, sheets } = plan
  const name = labels.sheet ?? ((i) => `${i + 1}`)
  const inkscape = { backdrop: labels.backdrop ?? 'Backdrop', plan: labels.plan ?? 'Plan' }
  const ids = { next: 0, inline: true }
  const pages = sheets.map((_, i) => `<inkscape:page id="page${i + 1}" x="0" y="${num(i * (pageH + PAGE_GAP))}"`
    + ` width="${num(pageW)}" height="${num(pageH)}" inkscape:label="${esc(name(i))}"/>`).join('')
  const layers = sheets.map((sheet, i) => `<g id="sheet${i + 1}" inkscape:groupmode="layer" inkscape:label="${esc(name(i))}"`
    + ` transform="translate(0 ${num(i * (pageH + PAGE_GAP))})">`
    + `<rect x="0" y="0" width="${num(pageW)}" height="${num(pageH)}" fill="#ffffff"/>`
    + renderItems(sheet.items, ids, inkscape) + '</g>').join('')
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<svg xmlns="http://www.w3.org/2000/svg" version="1.1"'
    + ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'
    + ' xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"'
    + ` width="${num(pageW)}mm" height="${num(pageH)}mm" viewBox="0 0 ${num(pageW)} ${num(pageH)}"`
    + ' font-family="Helvetica, Arial, sans-serif">'
    + `<sodipodi:namedview id="namedview" inkscape:document-units="mm">${pages}</sodipodi:namedview>`
    + layers + '</svg>'
}
