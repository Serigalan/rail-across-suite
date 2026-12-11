/**
 * Planes found in the 3D window ("Flächen erkennen", in measuring and in
 * re-referencing): the points drawn around a click (viewer.pointsNear) go to
 * RANSAC in a worker (planeWorker.js, planes.rs); what comes back is put into
 * the view's absolute coordinates and described as a surveyor reads a plane —
 * its tilt (degrees and per cent), the bearing it falls toward (gon), its
 * size —, with the angle between two, their mean perpendicular distance over
 * the points found within the search radius, and a point's distance from one.
 */

/** The radii around the click offered [m], and the one first chosen. */
export const PLANE_RADII = [0.5, 1, 2, 5]
export const PLANE_RADIUS = 2
/** How far a point may lie off its plane, offered [m], and the one first chosen. */
export const PLANE_THRESHOLDS = [0.005, 0.01, 0.02, 0.05]
export const PLANE_THRESHOLD = 0.01
/** How many of a plane's points are drawn at most. */
const DRAWN = 4000

let worker = null
let next = 1
const waiting = new Map()

function planeWorker() {
  if (!worker) {
    worker = new Worker(new URL('./planeWorker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.error) w?.reject(new Error(data.error))
      else w?.resolve(data)
    }
  }
  return worker
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (v) => { const l = Math.hypot(...v); return v.map(x => x / l) }

/** A plane's strike (the horizontal in it, east for one all but level) and its dip line, as planes.rs measures it. */
export function planeAxes(normal) {
  const h = cross([0, 0, 1], normal)
  let strike = Math.hypot(...h) < 0.0087 ? [1, 0, 0] : unit(h)
  if (strike[0] < -1e-9 || (Math.abs(strike[0]) <= 1e-9 && strike[1] < 0)) strike = strike.map(x => -x)
  return { strike, dip: cross(normal, strike) }
}

/**
 * The planes in the points `viewer` draws within `radius` of `centre`
 * (absolute view coordinates), of cloud `cloud` only if given: `{ planes,
 * points, voxel, hit, radius }` — each plane `{ normal, centroid, count, rms,
 * extent, drawn, points, radius }` in absolute coordinates (`drawn` some of its
 * points, for the view; `points` all of them, as offsets from the centroid in
 * a Float32Array [e, n, z, …] — only those within `radius` of the click),
 * `hit` the index of the plane the point nearest the centre lies on (or -1),
 * `points` how many were looked at.
 */
export async function findPlanes(viewer, centre, { radius = PLANE_RADIUS, threshold = PLANE_THRESHOLD, cloud = null } = {}) {
  const [oe, on, oz] = viewer.origin
  const local = [centre[0] - oe, centre[1] - on, centre[2] - oz]
  const { points, voxel } = viewer.pointsNear(local, radius, { cloud })
  const n = points.length / 3
  if (n < 30) return { planes: [], points: n, voxel, hit: -1, radius }
  const options = {
    threshold,
    // A plane is worth naming with a hundredth of the points around, and at least 30.
    minPoints: Math.max(30, Math.round(n / 100)),
    // Its points hang together over three times the spacing they were thinned to.
    link: Math.max(0.1, 3 * voxel),
    maxPlanes: 3,
  }
  const id = next++
  const answer = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }))
  planeWorker().postMessage({ id, points: points.slice(), options, base: document.baseURI })
  const { planes, labels } = await answer
  let hit = -1, best = Infinity
  for (let i = 0; i < n; i++) {
    const d = (points[3 * i] - local[0]) ** 2 + (points[3 * i + 1] - local[1]) ** 2 + (points[3 * i + 2] - local[2]) ** 2
    if (d < best) { best = d; hit = labels[i] - 1 }
  }
  return {
    points: n, voxel, hit, radius,
    planes: planes.map((p, k) => {
      const every = Math.max(1, Math.floor(p.count / DRAWN))
      const drawn = []
      const own = new Float32Array(3 * p.count)
      let m = 0
      for (let i = 0, seen = 0; i < n; i++) {
        if (labels[i] !== k + 1) continue
        if (seen++ % every === 0) drawn.push([points[3 * i] + oe, points[3 * i + 1] + on, points[3 * i + 2] + oz])
        if (m < own.length) {
          own[m++] = points[3 * i] - p.centroid[0]
          own[m++] = points[3 * i + 1] - p.centroid[1]
          own[m++] = points[3 * i + 2] - p.centroid[2]
        }
      }
      return {
        normal: p.normal, centroid: [p.centroid[0] + oe, p.centroid[1] + on, p.centroid[2] + oz],
        count: p.count, rms: p.rms, extent: p.extent, drawn, points: own.subarray(0, m), radius,
      }
    }),
  }
}

/**
 * A plane as a surveyor reads it: `tilt` [°] from level, `slope` [%] (null
 * for one upright), `toward` [gon] the bearing it falls toward — or, upright,
 * the one it faces —, `upright` within half a degree.
 */
export function describePlane({ normal }) {
  const tilt = Math.acos(Math.min(1, Math.abs(normal[2]))) * 180 / Math.PI
  const upright = tilt > 89.5
  const toward = Math.hypot(normal[0], normal[1]) < 1e-9 ? null
    : ((Math.atan2(normal[0], normal[1]) * 200 / Math.PI) + 400) % 400
  return { tilt, slope: upright ? null : Math.tan(tilt * Math.PI / 180) * 100, toward, upright }
}

/** The angle between two planes [°], 0…90. */
export const angleBetween = (a, b) => Math.acos(Math.min(1, Math.abs(dot(a.normal, b.normal)))) * 180 / Math.PI

/** How far a point (absolute) lies from a plane [m], positive on the side its normal points to. */
export const distanceToPlane = (p, plane) => dot(sub(p, plane.centroid), plane.normal)

/**
 * The mean perpendicular distance between two planes found, over their own
 * points only — those within the search radius of each click: every point of
 * `b` measured square to `a`, every point of `a` square to `b`, each set
 * turned so its mean is positive, and pooled. `{ mean, min, max, n, ab, ba,
 * foot }` [m] — `ab` the signed mean of b's points from a (along a's normal),
 * `ba` the other way, `foot` the point on `a` square below b's centroid, to
 * draw the distance by. Null where a plane carries no points.
 */
export function planeDistance(a, b) {
  const pa = a.points, pb = b.points
  if (!pa?.length || !pb?.length) return null
  const side = (pts, from, to) => {
    const base = dot(sub(from.centroid, to.centroid), to.normal)
    const [nx, ny, nz] = to.normal
    const d = new Float64Array(pts.length / 3)
    let sum = 0
    for (let i = 0; i < d.length; i++) {
      d[i] = base + pts[3 * i] * nx + pts[3 * i + 1] * ny + pts[3 * i + 2] * nz
      sum += d[i]
    }
    return { d, mean: sum / d.length }
  }
  const ab = side(pb, b, a), ba = side(pa, a, b)
  let sum = 0, min = Infinity, max = -Infinity, n = 0
  for (const { d, mean } of [ab, ba]) {
    const s = mean < 0 ? -1 : 1
    for (const v of d) { const x = s * v; sum += x; n++; if (x < min) min = x; if (x > max) max = x }
  }
  const foot = b.centroid.map((x, i) => x - ab.mean * a.normal[i])
  return { mean: sum / n, min, max, n, ab: ab.mean, ba: ba.mean, foot }
}

/** The rectangle a plane's points span, its four corners (absolute), to draw it by. */
export function planeQuad(plane) {
  const { strike, dip } = planeAxes(plane.normal)
  const [a, b] = plane.extent.map(x => x / 2)
  return [[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [0, 1, 2].map(i => plane.centroid[i] + u * strike[i] + v * dip[i]))
}
