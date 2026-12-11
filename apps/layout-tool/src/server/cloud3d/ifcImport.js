import * as THREE from 'three'
import { bodiesOf } from './ifcRead'

/**
 * IFC models read into the 3D window: web-ifc (MPL-2.0) and its WebAssembly
 * module loaded the first time a file is read, a chunk of their own, then
 * kept for the next file. Each file is read and closed again; what stays is
 * its bodies as three.js meshes (ifcRead.js says where they go).
 */
let loading = null

function ifcApi() {
  loading ??= (async () => {
    const [W, { default: wasm }] = await Promise.all([import('web-ifc'), import('web-ifc/web-ifc.wasm?url')])
    const api = new W.IfcAPI()
    // One thread: the multi-threaded module needs a page isolated across origins.
    await api.Init(() => new URL(wasm, document.baseURI).href, true)
    return { api, W }
  })().catch((err) => { loading = null; throw err })
  return loading
}

/**
 * An IFC file (a File) read in the view's frame: `{ group, georeferenced,
 * epsg, elements, triangles }` — the group one mesh per colour —, or an error
 * thrown where the file is not one web-ifc reads.
 */
export async function readIfcFile(file, { viewCrs, origin, mapper }) {
  const { api, W } = await ifcApi()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false })
  if (model < 0) throw new Error('not an IFC file')
  try {
    const read = bodiesOf(api, W, model, { viewCrs, origin, mapper })
    return { ...read, group: groupOf(read.meshes) }
  } finally {
    api.CloseModel(model)
  }
}

/** The meshes as one group, each a colour, transparent where the file says so. */
function groupOf(meshes) {
  const group = new THREE.Group()
  for (const { color: [r, g, b, a], positions, indices } of meshes) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeVertexNormals()
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(r, g, b), side: THREE.DoubleSide, flatShading: true,
      transparent: a < 1, opacity: a, depthWrite: a >= 1,
    })
    group.add(new THREE.Mesh(geometry, material))
  }
  return group
}
