import DOMPurify from 'dompurify'

// An uploaded SVG logo set into a plan's SVG as an SVG — nested at its place,
// so a drawing program (Inkscape) opens it as the drawing it is, not as a
// picture of one. What was uploaded is not ours: it passes DOMPurify's SVG
// profile first, its links are kept to its own parts and to embedded raster
// pictures, its ids are made its own (two logos on a sheet, one logo on every
// sheet) and its style sheet is kept to it. Without a browser (DOMPurify needs
// one) it stays the image of its data.

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
/** What a link in a logo may name: a part of it, or a raster picture embedded in it. */
const OWN_REF = /^#/
const RASTER = /^data:image\/(png|jpe?g|gif|webp);base64,/i

/** The SVG of a data URL as text, or null where it is none. */
export function svgText(dataUrl) {
  const [head, body = ''] = String(dataUrl ?? '').split(',', 2)
  if (!/^data:image\/svg\+xml/i.test(head)) return null
  if (!/;base64/i.test(head)) return decodeURIComponent(body)
  const bin = atob(body)
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)))
}

/**
 * `value` with every url(#id) naming its new id (`rename`), and every url()
 * that names something outside — fetched when the file is opened — gone ('none').
 */
export function renameRefs(value, rename) {
  return String(value).replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (_, _q, ref) => {
    const own = ref.trim()
    if (!OWN_REF.test(own)) return 'none'
    return `url(#${rename.get(own.slice(1)) ?? own.slice(1)})`
  })
}

/** A selector of the logo's style sheet kept to the element `#scope`, its ids renamed. */
function scopeSelector(sel, scope, rename) {
  const renamed = sel.trim().replace(/#([\w-]+)/g, (m, id) => (rename.has(id) ? `#${rename.get(id)}` : m))
  if (!renamed) return null
  // The logo's root, as the sheet names it, is the scope itself.
  const root = renamed.match(/^(?::root|svg)(?![\w-])(.*)$/)
  return root ? `#${scope}${root[1]}` : `#${scope} ${renamed}`
}

/**
 * The style sheet of a logo kept to it: every rule's selectors under
 * `#scope`, its ids renamed, its url()s its own; at-rules (@import,
 * @font-face, @media …) left out — they would reach beyond the logo.
 */
export function scopeCss(css, scope, rename = new Map()) {
  const text = String(css).replace(/\/\*[\s\S]*?\*\//g, '')
  const out = []
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) break
    const head = text.slice(i, open).trim()
    // The block, to its matching brace.
    let depth = 1
    let j = open + 1
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth++
      else if (text[j] === '}') depth--
      j++
    }
    const body = text.slice(open + 1, j - 1)
    i = j
    // An at-rule without a block (@import …;) ends at its semicolon.
    const at = head.lastIndexOf(';')
    const selectors = (at >= 0 ? head.slice(at + 1) : head).trim()
    if (!selectors || selectors.startsWith('@')) continue
    const scoped = selectors.split(',').map(s => scopeSelector(s, scope, rename)).filter(Boolean)
    if (scoped.length && !/[{}]/.test(body)) out.push(`${scoped.join(',')}{${renameRefs(body, rename)}}`)
  }
  return out.join('')
}

/** The links of an element, by their names. */
const LINKS = ['href', 'xlink:href']

/**
 * An uploaded SVG, cleaned, as an `<svg>` element's markup at {x, y, w, h}
 * (`place`, page millimetres), its ids beginning with `prefix`; null where it
 * cannot be (no browser, nothing that is an SVG).
 */
export function inlineSvg(text, place, prefix) {
  if (!text || !DOMPurify.isSupported || typeof XMLSerializer === 'undefined') return null
  const fragment = DOMPurify.sanitize(text, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['a', 'foreignObject', 'script', 'animate', 'set', 'animateMotion', 'animateTransform'],
    RETURN_DOM_FRAGMENT: true,
  })
  const svg = [...(fragment?.childNodes ?? [])].find(n => n.namespaceURI === SVG_NS && n.localName === 'svg')
  if (!svg) return null

  // Every id its own: the logo's prefix before it.
  const rename = new Map()
  for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
    const id = el.getAttribute('id')
    if (id && !rename.has(id)) rename.set(id, `${prefix}-${id}`)
  }
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    if (el.hasAttribute('id')) el.setAttribute('id', rename.get(el.getAttribute('id')))
    for (const name of LINKS) {
      const value = (name === 'href' ? el.getAttribute('href') : el.getAttributeNS(XLINK_NS, 'href'))
      if (value == null) continue
      const v = value.trim()
      const kept = OWN_REF.test(v) ? `#${rename.get(v.slice(1)) ?? v.slice(1)}` : RASTER.test(v) ? v : null
      if (name === 'href') {
        if (kept == null) el.removeAttribute('href')
        else el.setAttribute('href', kept)
      } else if (kept == null) el.removeAttributeNS(XLINK_NS, 'href')
      else el.setAttributeNS(XLINK_NS, 'xlink:href', kept)
    }
    for (const attr of [...el.attributes]) {
      if (/url\(/i.test(attr.value)) el.setAttribute(attr.name, renameRefs(attr.value, rename))
    }
  }
  // The root is the scope its style sheets are kept to.
  svg.setAttribute('id', prefix)
  for (const style of svg.querySelectorAll('style')) style.textContent = scopeCss(style.textContent, prefix, rename)

  // At its place on the page, the logo's own box (viewBox) fitted into it.
  if (!svg.hasAttribute('viewBox')) {
    const w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height'))
    if (w > 0 && h > 0) svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  }
  const n = (v) => String(Math.round(v * 1000) / 1000)
  svg.setAttribute('x', n(place.x))
  svg.setAttribute('y', n(place.y))
  svg.setAttribute('width', n(place.w))
  svg.setAttribute('height', n(place.h))
  if (place.opacity != null && place.opacity < 1) svg.setAttribute('opacity', n(place.opacity))
  return new XMLSerializer().serializeToString(svg)
}
