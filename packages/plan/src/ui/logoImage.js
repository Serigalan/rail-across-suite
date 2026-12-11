/** Longest side a stored logo keeps [px] — a print of a few cm needs no more. */
const MAX_PX = 600
/** Longest side of the picture an SVG logo keeps beside it, for where it cannot be drawn as vectors [px]. */
const SVG_FALLBACK_PX = 1200

const isSvg = (file) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name ?? '')

/** Text as a base64 data URL, UTF-8. */
const textDataUrl = (text, mime) => {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `data:${mime};base64,${btoa(bin)}`
}

/**
 * An SVG's own size, from its width and height or else its viewBox, and the
 * SVG with both set — a browser draws an SVG without them into a canvas at a
 * size of its own choosing, or not at all.
 */
export function svgSized(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const svg = doc.documentElement
  if (!svg || svg.nodeName !== 'svg') throw new Error('svg')
  cleanSvg(svg)
  const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const length = (v) => (/^[\d.]+(px)?$/.test(v ?? '') ? parseFloat(v) : NaN)
  let w = length(svg.getAttribute('width'))
  let h = length(svg.getAttribute('height'))
  if (!(w > 0 && h > 0) && box.length === 4 && box[2] > 0 && box[3] > 0) [w, h] = [box[2], box[3]]
  if (!(w > 0 && h > 0)) [w, h] = [300, 150]
  svg.setAttribute('width', String(w))
  svg.setAttribute('height', String(h))
  return { w, h, text: new XMLSerializer().serializeToString(svg) }
}

/**
 * An SVG with nothing in it that could run: no scripts, no foreign content,
 * no event attributes, no links to script — a logo is a picture.
 */
export function cleanSvg(svg) {
  for (const el of [...svg.querySelectorAll('script, foreignObject')]) el.remove()
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name)
    }
  }
  return svg
}

/** A picture of a URL the browser can show, its longest side at most `maxPx`, as a PNG data URL. */
function rasterize(url, maxPx) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const nw = img.naturalWidth || img.width || maxPx
      const nh = img.naturalHeight || img.height || maxPx
      const k = Math.min(1, maxPx / Math.max(nw, nh))
      const w = Math.max(1, Math.round(nw * k))
      const h = Math.max(1, Math.round(nh * k))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d').drawImage(img, 0, 0, w, h)
      resolve({ dataUrl: canvas.toDataURL('image/png'), w, h })
    }
    img.onerror = () => reject(new Error('image'))
    img.src = url
  })
}

/**
 * Read an image file into a logo { dataUrl, w, h }. An SVG stays an SVG
 * (`svg: true`), drawn as vectors in the SVG and the PDF, with a picture of it
 * (`png`) for where it cannot be; any other format the browser can show (JPEG,
 * WebP …) becomes a PNG of bounded size, which keeps the store small.
 */
export async function fileToLogo(file, maxPx = MAX_PX) {
  if (isSvg(file)) {
    const { w, h, text } = svgSized(await file.text())
    const dataUrl = textDataUrl(text, 'image/svg+xml')
    const png = await rasterize(dataUrl, SVG_FALLBACK_PX)
    return { dataUrl, w, h, svg: true, png: png.dataUrl }
  }
  const url = URL.createObjectURL(file)
  try {
    return await rasterize(url, maxPx)
  } finally {
    URL.revokeObjectURL(url)
  }
}
