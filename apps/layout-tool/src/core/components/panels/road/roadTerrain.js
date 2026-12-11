import { utmToWgs84 } from '@rail-across/core/geometry'
import { chosenTerrainSource, sampleHeightsWithSource } from '../../../utils/elevation'

/**
 * The ground's heights at points of a road's plane ([[E, N], …]), null where
 * no source has one — from the terrain source chosen in the settings, as the
 * height profile reads them.
 */
export async function groundAt(points, epsg) {
  if (!points.length) return []
  const { heights } = await sampleHeightsWithSource(points.map(([e, n]) => utmToWgs84(e, n, epsg)), { source: chosenTerrainSource() })
  return heights
}
