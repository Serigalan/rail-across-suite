import { useRef, useState } from 'react'
import * as THREE from 'three'
import { planeMapper } from '../../core/utils/pointCloud'
import { readIfcFile } from './ifcImport'

/**
 * The IFC models read into the 3D window, for this window only — nothing of
 * them goes to the project: `{ models, busy, error, read(file), show(key, on),
 * remove(key), frame(key) }`, each model `{ key, name, visible, elements,
 * triangles, georeferenced, epsg }`. `viewerRef` the viewer, `geometryRef`
 * the view's plane and origin.
 */
export default function useIfcModels(viewerRef, geometryRef) {
  const [models, setModels] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const groups = useRef(new Map())
  const next = useRef(1)

  const read = async (file) => {
    const viewer = viewerRef.current, geo = geometryRef.current
    if (!viewer || !geo) return
    setBusy(true)
    setError(null)
    try {
      const out = await readIfcFile(file, { viewCrs: geo.viewCrs, origin: geo.origin, mapper: planeMapper })
      if (!out.elements) throw new Error('no_bodies')
      const key = `ifc-${next.current++}`
      groups.current.set(key, out.group)
      viewer.addIfc(key, out.group)
      setModels(list => [...list, {
        key, name: file.name, visible: true, elements: out.elements, triangles: out.triangles,
        georeferenced: out.georeferenced, epsg: out.epsg,
      }])
      // The view turned to the model read.
      viewer.frame(new THREE.Box3().setFromObject(out.group))
    } catch (err) {
      setError(err?.message === 'no_bodies' ? 'no_bodies' : (err?.message ?? String(err)))
    } finally {
      setBusy(false)
    }
  }

  const show = (key, on) => {
    viewerRef.current?.setIfcVisible(key, on)
    setModels(list => list.map(m => (m.key === key ? { ...m, visible: on } : m)))
  }

  const remove = (key) => {
    viewerRef.current?.removeIfc(key)
    groups.current.delete(key)
    setModels(list => list.filter(m => m.key !== key))
  }

  const frame = (key) => {
    const g = groups.current.get(key)
    if (g) viewerRef.current?.frame(new THREE.Box3().setFromObject(g))
  }

  return { models, busy, error, read, show, remove, frame }
}
