// A picture of the title block — an own logo, a party's, the location sketch
// — as the project keeps it (`record.planHeader`): { dataUrl, w, h, svg?, png? }.
// The project is written by every member, and the preview sets the plan's SVG
// into the page as markup: what is not a picture's base64 data URL of a known
// type is no picture, so that nothing a member wrote can leave the attribute
// it is put in.

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]*={0,2}$/

/** Whether `url` is a picture's base64 data URL (PNG, JPEG, GIF, WebP or SVG). */
export const isImageDataUrl = (url) => typeof url === 'string' && IMAGE_DATA_URL.test(url)

const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * A stored picture as the title block may use it, or null: its data URL a
 * picture's, its size two positive numbers; an SVG's raster fallback kept only
 * where it is a picture's data URL too.
 */
export function storedImage(image) {
  if (!image || typeof image !== 'object' || !isImageDataUrl(image.dataUrl)) return null
  if (!positive(image.w) || !positive(image.h)) return null
  const out = { dataUrl: image.dataUrl, w: image.w, h: image.h }
  if (image.svg === true) {
    out.svg = true
    if (isImageDataUrl(image.png)) out.png = image.png
  }
  return out
}
