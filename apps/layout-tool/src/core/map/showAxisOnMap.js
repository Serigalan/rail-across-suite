import maplibregl from 'maplibre-gl'
import { axisOutline } from '@rail-across/core/survey'
import { utmToWgs84 } from '@rail-across/core/geometry'

/** Fit the map (`map` the MapContext's ref) to a reference axis. */
export function showAxisOnMap(map, axis) {
  const coords = axisOutline(axis, 5).map(([e, n]) => utmToWgs84(e, n, axis.epsg))
  if (!coords.length || !map?.current) return
  const box = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]))
  map.current.fitBounds(box, { padding: 80, maxZoom: 18 })
}
