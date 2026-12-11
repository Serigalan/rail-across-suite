/**
 * IFC models read into the 3D window (decision 0018): the bodies of a file
 * as triangles in the view's frame, through web-ifc (MPL-2.0), which the
 * window loads the first time a file is read (ifcImport.js). This file holds
 * what does not depend on the browser, so that the tests read a file in Node.
 *
 * web-ifc hands each body over with its placement as a matrix whose frame
 * has its y up (x, z, −y of the file's); the file's own frame is turned back,
 * then placed by its map conversion (IfcMapConversion: eastings, northings,
 * height, the x axis's direction and the scale) into its plane
 * (IfcProjectedCRS, `EPSG:…`), carried into the view's plane where it is
 * another, and taken less the view's origin. A file without a map conversion
 * is laid with the middle of its bodies on the view's origin.
 */

/** The SI prefixes of a length unit, as factors to the metre. */
const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 }

/** A value of web-ifc's line, a plain number or string. */
const val = (x) => (x && typeof x === 'object' && 'value' in x ? x.value : x)

/** The lines of one type, as objects with their references followed. */
function linesOf(api, model, type) {
  const ids = api.GetLineIDsWithType(model, type)
  const out = []
  for (let i = 0; i < ids.size(); i++) out.push(api.GetLine(model, ids.get(i), true))
  return out
}

/** The model's length unit in metres (1 where it is not an SI unit with a prefix). */
function lengthUnit(api, W, model) {
  for (const u of linesOf(api, model, W.IFCSIUNIT)) {
    if (val(u.UnitType) !== 'LENGTHUNIT') continue
    return PREFIX[val(u.Prefix)] ?? 1
  }
  return 1
}

/**
 * The file's map conversion: `{ epsg, e, n, h, a, b, k }` — its plane's EPSG
 * code (null where its name says none), the false origin, the x axis's
 * direction (a, b, a unit vector) and the scale of the plane against the
 * metres web-ifc gives —, or null without one.
 */
export function mapConversionOf(api, W, model) {
  const [mc] = linesOf(api, model, W.IFCMAPCONVERSION)
  if (!mc) return null
  const name = String(val(mc.TargetCRS?.Name) ?? '')
  const code = /(?:EPSG)?\D*(\d{4,6})\s*$/i.exec(name)
  let a = Number(val(mc.XAxisAbscissa) ?? 1), b = Number(val(mc.XAxisOrdinate) ?? 0)
  const len = Math.hypot(a, b) || 1
  a /= len; b /= len
  // The scale turns the model's length unit into the plane's. web-ifc gives
  // metres already, so a scale that does only that is none; one written as 1
  // for a model in millimetres (often so) is taken as none, too.
  const unit = lengthUnit(api, W, model)
  const scale = Number(val(mc.Scale) ?? 1) || 1
  let k = scale / unit
  if (Math.abs(k - 1) > 0.1) k = Math.abs(scale - 1) <= 0.1 ? scale : 1
  return {
    epsg: code ? Number(code[1]) : null,
    e: Number(val(mc.Eastings) ?? 0), n: Number(val(mc.Northings) ?? 0), h: Number(val(mc.OrthogonalHeight) ?? 0),
    a, b, k,
  }
}

/**
 * The bodies of an opened model in the view's frame: `{ meshes: [{ color,
 * positions, indices }], georeferenced, epsg, elements, triangles }` — one
 * mesh per colour (positions Float32Array of x east, y north, z up in metres
 * from `origin`, indices Uint32Array; color [r, g, b, a] 0–1). `viewCrs` the
 * view's plane, `origin` its origin [e, n, z], `mapper(from, to)` a function
 * (e, n) → [e, n] between two planes.
 */
export function bodiesOf(api, W, model, { viewCrs, origin, mapper }) {
  const map = mapConversionOf(api, W, model)
  const toView = map?.epsg && viewCrs && Number(map.epsg) !== Number(viewCrs) ? mapper(map.epsg, viewCrs) : null
  const byColor = new Map()
  const elements = new Set()
  let triangles = 0
  api.StreamAllMeshes(model, (mesh) => {
    const placed = mesh.geometries
    for (let i = 0; i < placed.size(); i++) {
      const pg = placed.get(i)
      const geometry = api.GetGeometry(model, pg.geometryExpressID)
      const v = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize())
      const ix = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize())
      geometry.delete?.()
      if (!ix.length) continue
      const c = pg.color
      const color = [c.x, c.y, c.z, c.w]
      const key = color.map(x => Math.round(x * 255)).join(',')
      let bucket = byColor.get(key)
      if (!bucket) byColor.set(key, bucket = { color, points: [], indices: [] })
      const m = pg.flatTransformation
      const base = bucket.points.length / 3
      for (let k = 0; k < v.length; k += 6) {
        const x = v[k], y = v[k + 1], z = v[k + 2]
        // web-ifc's frame (y up) back to the file's (z up).
        const fx = m[0] * x + m[4] * y + m[8] * z + m[12]
        const fy = -(m[2] * x + m[6] * y + m[10] * z + m[14])
        const fz = m[1] * x + m[5] * y + m[9] * z + m[13]
        bucket.points.push(fx, fy, fz)
      }
      for (let k = 0; k < ix.length; k++) bucket.indices.push(base + ix[k])
      triangles += ix.length / 3
      elements.add(mesh.expressID)
    }
  })

  // Where the bodies go: through the map conversion into the plane, else
  // their middle onto the view's origin, their foot at its height.
  let place
  if (map) {
    place = (x, y, z) => {
      let e = map.e + map.k * (x * map.a - y * map.b)
      let n = map.n + map.k * (x * map.b + y * map.a)
      if (toView) [e, n] = toView(e, n)
      return [e - origin[0], n - origin[1], map.h + z - origin[2]]
    }
  } else {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const { points } of byColor.values()) {
      for (let k = 0; k < points.length; k += 3) {
        for (let j = 0; j < 3; j++) { min[j] = Math.min(min[j], points[k + j]); max[j] = Math.max(max[j], points[k + j]) }
      }
    }
    const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2
    place = (x, y, z) => [x - cx, y - cy, z - min[2]]
  }
  const meshes = [...byColor.values()].map(({ color, points, indices }) => {
    const positions = new Float32Array(points.length)
    for (let k = 0; k < points.length; k += 3) {
      const [x, y, z] = place(points[k], points[k + 1], points[k + 2])
      positions[k] = x; positions[k + 1] = y; positions[k + 2] = z
    }
    return { color, positions, indices: Uint32Array.from(indices) }
  })
  return { meshes, georeferenced: Boolean(map), epsg: map?.epsg ?? null, elements: elements.size, triangles }
}
