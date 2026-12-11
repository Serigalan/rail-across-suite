import { utmToWgs84 } from '@rail-across/core/geometry'

// How the plan and the panels show the study: the emission's colours, the
// receivers' by their use, where a receiver is drawn.

/** The emission's classes: from this level on [dB(A) at 25 m], this colour. */
export const EMISSION_CLASSES = [
  [-Infinity, '#2b8a3e'], [55, '#82c91e'], [60, '#fcc419'], [65, '#fd7e14'], [70, '#e8590c'], [75, '#c92a2a'],
]
export const USE_COLORS = { detachedHouse: '#1c7ed6', apartmentBuilding: '#7048e8', commercial: '#868e96' }

/** Where a receiver is drawn: [lng, lat], or null. */
export const lngLatOf = (r) => (r?.position?.length >= 2 && r.epsg ? utmToWgs84(r.position[0], r.position[1], r.epsg) : null)
