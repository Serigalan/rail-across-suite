// SVG-based curved labels that follow LineString geometry.
//
// One shared full-viewport SVG hosts all labels (instead of one SVG per
// label). On map movement only the viewport-visible labels are reprojected;
// labels whose on-screen path is shorter than their text are hidden.

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Below this zoom no label is drawn, and the type size is measured from it. */
const MIN_ZOOM = 16

/**
 * A turnout's designation goes earlier than the rest. Every other label is
 * written along the element it belongs to and drops out on its own once that
 * element is too short on screen to carry the text; this one is set beside the
 * turnout and belongs to no element, so it needs a zoom of its own to go by.
 */
export const SWITCH_LABEL_MIN_ZOOM = 18

let _labels = []          // { coords, bbox, pathEl, textEl, unitWidth, minZoom, avoid, ring }
let _container = null
let _svg = null
let _debounceTimer = null
// Counts the times every label was dropped at once, so a caller holding on to
// labels of its own (trackLayers) knows they are gone.
let _generation = 0

/** Changes whenever clearTrackLabels has dropped every label. */
export const labelGeneration = () => _generation

function ensureSvg(map) {
  // The container lives in the map's canvas container — of *this* map. A map
  // made anew (a project opened again from the start page) has a canvas of its
  // own while the old one hangs on, detached: still a parent, so asking for
  // one was not enough, and every label went on being drawn into the old map,
  // out of sight, until the topology view happened to clear them all. Moved
  // over, the labels go with it.
  const host = map.getCanvasContainer()
  if (_container && _container.parentNode !== host) {
    if (host) host.appendChild(_container)
    else { _container = null; _svg = null }
  }
  if (_svg) return _svg
  _container = document.createElement('div')
  _container.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:1'
  map.getCanvasContainer().appendChild(_container)
  _svg = document.createElementNS(SVG_NS, 'svg')
  _svg.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none'
  _container.appendChild(_svg)
  for (const label of _labels) {           // re-attach after container loss
    _svg.appendChild(label.pathEl)
    if (label.ring) _svg.appendChild(label.ring.el)
    _svg.appendChild(label.textEl)
  }
  return _svg
}

// `text` is either a plain string, or an array of parts for rich labels:
//   [{ t: 'l' }, { t: 'u', sub: true }, { t: ' = 60m' }]  →  l with subscript u.
function appendText(textPath, text) {
  if (!Array.isArray(text)) {
    textPath.textContent = text
    return
  }
  for (const part of text) {
    const tspan = document.createElementNS(SVG_NS, 'tspan')
    tspan.textContent = part.t
    if (part.sub) {
      tspan.setAttribute('baseline-shift', '-25%')
      tspan.setAttribute('font-size', '75%')
    }
    textPath.appendChild(tspan)
  }
}

// Approximate text width in font-size units (average glyph ≈ 0.62 em;
// subscript parts are rendered at 75%).
function estimateUnitWidth(text) {
  const parts = Array.isArray(text) ? text : [{ t: text }]
  let units = 0
  for (const part of parts) units += part.t.length * (part.sub ? 0.75 : 1)
  return units * 0.62
}

export function updateLabels(map) {
  if (_labels.length === 0) return
  if (_debounceTimer !== null) return
  _debounceTimer = requestAnimationFrame(() => {
    _debounceTimer = null
    _updateLabelsNow(map)
  })
}

function _updateLabelsNow(map) {
  // Labels kept from a map that has since been replaced move to this one.
  ensureSvg(map)
  const zoom = map.getZoom()
  const visible = zoom > MIN_ZOOM
  if (_svg) _svg.style.display = visible ? '' : 'none'
  if (!visible) return

  const fontSize = Math.round(7 + (zoom - MIN_ZOOM) * (17 / 9))
  const bounds = map.getBounds()
  const west = bounds.getWest(), east = bounds.getEast()
  const south = bounds.getSouth(), north = bounds.getNorth()

  for (const label of _labels) {
    if (label.ring) label.ring.el.style.display = 'none'
    if (zoom <= label.minZoom) {
      label.textEl.style.display = 'none'
      continue
    }
    const [minX, minY, maxX, maxY] = label.bbox
    if (maxX < west || minX > east || maxY < south || minY > north) {
      label.textEl.style.display = 'none'
      continue
    }

    // Project to screen pixels; reverse when the text would be upside-down.
    const points = label.coords.map(c => map.project(c))
    const leftToRight = points[points.length - 1].x >= points[0].x
    const ordered = leftToRight ? points : [...points].reverse()

    let d = `M ${ordered[0].x} ${ordered[0].y}`
    let screenLen = 0
    for (let j = 1; j < ordered.length; j++) {
      d += ` L ${ordered[j].x} ${ordered[j].y}`
      screenLen += Math.hypot(ordered[j].x - ordered[j - 1].x, ordered[j].y - ordered[j - 1].y)
    }

    // Text hangs above its line. Where the label was given something it must
    // not cover — a switch body, which fills the side one of its two routes
    // faces — and that thing lies above the line here, the text goes below it
    // instead. Decided on screen, so it holds however the map is turned and
    // whichever way round the element itself was stored.
    const dy = coversAvoid(map, label, ordered) ? fontSize * 1.1 : -fontSize * 0.4
    // A ring (a turnout's number) stands at the line's first point — the
    // turnout's beginning —, level with the text; the text keeps clear of it.
    const ringSpace = label.ring ? placeRing(label.ring, points, dy, fontSize) : 0

    // Hide labels that do not fit on their element.
    if (screenLen < label.unitWidth * fontSize + ringSpace) {
      label.textEl.style.display = 'none'
      continue
    }

    label.textEl.style.display = ''
    label.pathEl.setAttribute('d', d)
    label.textEl.setAttribute('font-size', fontSize)
    label.textEl.setAttribute('dy', dy)
    // Centred on what the ring leaves of the line: it stands at the first
    // point, which is the path's start drawn left to right, else its end.
    const centre = ringSpace ? (leftToRight ? ringSpace + (screenLen - ringSpace) / 2 : (screenLen - ringSpace) / 2) : null
    label.textPath.setAttribute('startOffset', centre == null ? '50%' : String(centre))
  }
}

/**
 * The ring with a turnout's number at the first point of its label's line
 * (`points`, on screen), shifted across the line as far as the text hangs
 * (`dy`, down positive in the text's own frame). Returns the room it takes
 * along the line [px].
 */
function placeRing(ring, points, dy, fontSize) {
  const [a, b] = points
  if (!a || !b) return 0
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  // The text's up on screen: the left normal of the line as the text runs,
  // which is left to right — so of the line's own direction, turned where it
  // runs right to left.
  let dx = (b.x - a.x) / len, dyl = (b.y - a.y) / len
  if (points[points.length - 1].x < a.x) { dx = -dx; dyl = -dyl }
  const up = { x: dyl, y: -dx }
  // The middle of a line of text lies some 0.35 em above its baseline.
  const lift = -(dy - fontSize * 0.35)
  const r = fontSize * 0.75
  // Moved a little along the line, towards the designation beside it.
  const along = r * 1.7
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len
  const cx = a.x + up.x * lift + ux * along, cy = a.y + up.y * lift + uy * along
  ring.circle.setAttribute('cx', cx)
  ring.circle.setAttribute('cy', cy)
  ring.circle.setAttribute('r', r)
  ring.text.setAttribute('x', cx)
  ring.text.setAttribute('y', cy)
  ring.text.setAttribute('font-size', fontSize * 0.85)
  ring.el.style.display = ''
  return along + r + fontSize * 0.3
}

/**
 * Does the label's own side of its line — the side the text hangs on — face the
 * point the label was told to keep clear of? Screen coordinates run y down, so
 * that side is the one a negative cross product puts a point on.
 */
function coversAvoid(map, label, ordered) {
  if (!label.avoid || ordered.length < 2) return false
  const i = Math.max(0, Math.floor((ordered.length - 1) / 2))
  const p = ordered[i], q = ordered[i + 1] ?? ordered[i - 1] ?? p
  const dx = q.x - p.x, dy = q.y - p.y
  if (!dx && !dy) return false
  const a = map.project(label.avoid)
  return dx * (a.y - p.y) - dy * (a.x - p.x) < 0
}

export function clearTrackLabels() {
  if (_debounceTimer !== null) {
    cancelAnimationFrame(_debounceTimer)
    _debounceTimer = null
  }
  _labels = []
  _generation++
  _container?.remove()
  _container = null
  _svg = null
}

export function createTrackLabel(map, coords, text, { minZoom = MIN_ZOOM, avoid = null, badge = null } = {}) {
  const svg = ensureSvg(map)
  // A badge (a turnout's number): in a ring at the line's first point, the turnout's beginning.
  let ring = null
  if (badge != null && badge !== '') {
    ring = { el: document.createElementNS(SVG_NS, 'g'), circle: document.createElementNS(SVG_NS, 'circle'), text: document.createElementNS(SVG_NS, 'text') }
    ring.circle.setAttribute('class', 'track-label-ring')
    ring.text.setAttribute('class', 'track-label-ring-text')
    ring.text.setAttribute('text-anchor', 'middle')
    ring.text.setAttribute('dominant-baseline', 'central')
    ring.text.textContent = String(badge)
    ring.el.append(ring.circle, ring.text)
    ring.el.style.display = 'none'
  }

  const pathId = `lbl-${Math.random().toString(36).slice(2)}`
  const pathEl = document.createElementNS(SVG_NS, 'path')
  pathEl.setAttribute('id', pathId)
  pathEl.setAttribute('fill', 'none')

  const textEl = document.createElementNS(SVG_NS, 'text')
  textEl.setAttribute('class', 'track-label-svg')
  const textPath = document.createElementNS(SVG_NS, 'textPath')
  textPath.setAttribute('href', `#${pathId}`)
  textPath.setAttribute('startOffset', '50%')
  textPath.setAttribute('text-anchor', 'middle')
  appendText(textPath, text)
  textEl.appendChild(textPath)

  svg.appendChild(pathEl)
  if (ring) svg.appendChild(ring.el)
  svg.appendChild(textEl)

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of coords) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }

  const label = {
    coords, bbox: [minX, minY, maxX, maxY], pathEl, textEl,
    unitWidth: estimateUnitWidth(text), minZoom, avoid, ring, textPath,
  }
  _labels.push(label)
  return label
}

/** Take these labels (as createTrackLabel returned them) off the map, and only these. */
export function removeTrackLabels(labels) {
  if (!labels?.length) return
  const gone = new Set(labels)
  for (const label of labels) { label.pathEl.remove(); label.textEl.remove(); label.ring?.el.remove() }
  _labels = _labels.filter(l => !gone.has(l))
}
