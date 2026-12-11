import * as THREE from 'three'

/**
 * The project's model in the 3D window (decision 0018): the core's model
 * (`modelScene` in the view's own plane and origin) as three.js meshes, one
 * group per kind — rails, sleepers, ballast, platforms, … — each to be shown
 * or hidden on its own; and where the sleepers lie, so that the points of a
 * cloud close to them can be left out.
 */

/** The kinds in the order the panel lists them. */
export const MODEL_KINDS = [
  'rail', 'sleepers', 'ballast', 'platform', 'bufferStop', 'signal', 'mast', 'contactWire',
  'noiseBarrier', 'retainingWall', 'bridgeDeck',
]

/**
 * How far around the sleepers the points of a cloud may be left out [m]: to
 * the side — beyond its ends and its edges — and along its height, above and
 * below it (the ballast beneath, the rails and fastenings on it).
 */
export const SLEEPER_CLEARANCE = { side: 0.4, height: 2 }

/** The edge of a cell of the sleepers' index [m]. */
const CELL = 1

/** How far a share of a box's edge lies outside 0…1. */
const outside = (u) => (u < 0 ? -u : u > 1 ? u - 1 : 0)

const colorOf = (o) => new THREE.Color(o.color[0], o.color[1], o.color[2])

/** A mesh's geometry from the scene's positions and triangles, its normals for the light. */
function geometryOf(o) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(o.positions, 3))
  g.setIndex(new THREE.BufferAttribute(o.indices, 1))
  g.computeVertexNormals()
  return g
}

/** An instance's place (13 numbers: place, the axes along, left and up, scale) as a matrix. */
function instanceMatrix(a, i, m) {
  const o = 13 * i, k = a[o + 12]
  return m.set(
    a[o + 3] * k, a[o + 6] * k, a[o + 9] * k, a[o],
    a[o + 4] * k, a[o + 7] * k, a[o + 10] * k, a[o + 1],
    a[o + 5] * k, a[o + 8] * k, a[o + 11] * k, a[o + 2],
    0, 0, 0, 1,
  )
}

/**
 * The model as groups by kind: `{ groups: Map<kind, THREE.Group>, counts }`.
 * A body that lies on the ground for want of a gradient (`draped`) has no
 * height in the plane: it is left out — so are the points around nothing.
 */
export function modelGroups(scene) {
  const groups = new Map()
  const counts = {}
  for (const o of scene.objects) {
    if (o.draped) continue
    const material = new THREE.MeshLambertMaterial({ color: colorOf(o), flatShading: true, side: THREE.DoubleSide })
    let mesh
    if (o.instances) {
      const n = o.instances.length / 13
      mesh = new THREE.InstancedMesh(geometryOf(o), material, n)
      const m = new THREE.Matrix4()
      for (let i = 0; i < n; i++) mesh.setMatrixAt(i, instanceMatrix(o.instances, i, m))
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      counts[o.kind] = (counts[o.kind] ?? 0) + n
    } else {
      mesh = new THREE.Mesh(geometryOf(o), material)
      // A turnout's sleepers are one mesh, each sleeper a box of 12 triangles.
      counts[o.kind] = (counts[o.kind] ?? 0) + (o.kind === 'sleepers' ? o.indices.length / 36 : 1)
    }
    mesh.userData.source = o.source
    if (!groups.has(o.kind)) groups.set(o.kind, new THREE.Group())
    groups.get(o.kind).add(mesh)
  }
  return { groups, counts }
}

/**
 * Every sleeper of the model as a box: a corner `o` and its three edges
 * `x, y, z` (vectors from it), in the view's frame. A sleeper placed many
 * times is its shape's box at each place; a turnout's sleepers come one box of
 * eight corners after the other (Mesh::cuboid).
 */
export function sleeperBoxes(scene) {
  const boxes = []
  const corner = (p, i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const fromCorners = (c) => ({ o: c[0], x: sub(c[1], c[0]), y: sub(c[3], c[0]), z: sub(c[4], c[0]) })
  for (const o of scene.objects) {
    if (o.kind !== 'sleepers' || o.draped) continue
    if (o.instances) {
      const shape = Array.from({ length: 8 }, (_, i) => corner(o.positions, i))
      const a = o.instances
      for (let n = 0; n < a.length / 13; n++) {
        const b = 13 * n, k = a[b + 12]
        const place = ([x, y, z]) => [0, 1, 2].map(c => a[b + c] + k * (x * a[b + 3 + c] + y * a[b + 6 + c] + z * a[b + 9 + c]))
        boxes.push(fromCorners(shape.map(place)))
      }
    } else {
      for (let i = 0; i + 8 <= o.positions.length / 3; i += 8) {
        boxes.push(fromCorners(Array.from({ length: 8 }, (_, j) => corner(o.positions, i + j))))
      }
    }
  }
  return boxes
}

/**
 * Which points lie within `reach` of a sleeper — `side` across its length and
 * width (as far from its footprint, its corners rounded), `height` above or
 * below it along its own height —: built once from the boxes (sleeperBoxes),
 * it answers for one tile's points — their positions in the tile's own frame
 * and the matrix that carries them into the view's — with one byte per
 * point, 1 where it lies that close to one.
 */
export function sleeperMask(boxes, reach = SLEEPER_CLEARANCE) {
  const { side, height } = reach
  const cells = new Map()
  const key = (ix, iy) => ix * 1e7 + iy
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  const prepared = boxes.map((b) => {
    const m = new THREE.Matrix3().set(b.x[0], b.y[0], b.z[0], b.x[1], b.y[1], b.z[1], b.x[2], b.y[2], b.z[2])
    if (Math.abs(m.determinant()) < 1e-12) return null
    const inv = m.clone().invert().elements   // column-major
    const len = [Math.hypot(...b.x), Math.hypot(...b.y), Math.hypot(...b.z)]
    const corners = [0, 1].flatMap(i => [0, 1].flatMap(j => [0, 1].map(k => [0, 1, 2].map(c => b.o[c] + i * b.x[c] + j * b.y[c] + k * b.z[c]))))
    // Its bounds grown by the reach along each of its edges: those of the box so grown.
    const grow = [0, 1, 2].map(c => side * Math.abs(b.x[c]) / len[0] + side * Math.abs(b.y[c]) / len[1] + height * Math.abs(b.z[c]) / len[2])
    const lo = [0, 1, 2].map(c => Math.min(...corners.map(p => p[c])) - grow[c])
    const hi = [0, 1, 2].map(c => Math.max(...corners.map(p => p[c])) + grow[c])
    x0 = Math.min(x0, lo[0]); y0 = Math.min(y0, lo[1]); z0 = Math.min(z0, lo[2])
    x1 = Math.max(x1, hi[0]); y1 = Math.max(y1, hi[1]); z1 = Math.max(z1, hi[2])
    return { o: b.o, inv, len, lo, hi }
  }).filter(Boolean)
  prepared.forEach((b) => {
    for (let ix = Math.floor(b.lo[0] / CELL); ix <= Math.floor(b.hi[0] / CELL); ix++) {
      for (let iy = Math.floor(b.lo[1] / CELL); iy <= Math.floor(b.hi[1] / CELL); iy++) {
        const k = key(ix, iy)
        if (!cells.has(k)) cells.set(k, [])
        cells.get(k).push(b)
      }
    }
  })
  const s2 = side * side
  /** Whether a point of the view lies within reach of a sleeper. */
  const near = (x, y, z) => {
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) return false
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)))
    if (!list) return false
    for (const b of list) {
      if (x < b.lo[0] || x > b.hi[0] || y < b.lo[1] || y > b.hi[1] || z < b.lo[2] || z > b.hi[2]) continue
      const dx = x - b.o[0], dy = y - b.o[1], dz = z - b.o[2], e = b.inv
      // Where it lies in the box's edges (0…1 inside), and how far outside along each.
      const a = outside(e[0] * dx + e[3] * dy + e[6] * dz) * b.len[0]
      const c = outside(e[1] * dx + e[4] * dy + e[7] * dz) * b.len[1]
      const h = outside(e[2] * dx + e[5] * dy + e[8] * dz) * b.len[2]
      if (a * a + c * c <= s2 && h <= height) return true
    }
    return false
  }
  return {
    empty: prepared.length === 0,
    near,
    /** One byte per point of a tile: 1 where it lies close to a sleeper. */
    of(position, count, matrix) {
      const out = new Uint8Array(count)
      if (!prepared.length) return out
      const m = matrix.elements
      for (let i = 0; i < count; i++) {
        const px = position[3 * i], py = position[3 * i + 1], pz = position[3 * i + 2]
        const x = m[0] * px + m[4] * py + m[8] * pz + m[12]
        const y = m[1] * px + m[5] * py + m[9] * pz + m[13]
        const z = m[2] * px + m[6] * py + m[10] * pz + m[14]
        if (near(x, y, z)) out[i] = 1
      }
      return out
    },
  }
}
