/**
 * What the worker needs of the store's tracks and switches, and nothing of
 * their display geometry: an element's kind, length, radii, transition form,
 * cant and speed, the switch it belongs to; a track's id, plane and heights; a switch's ports and names.
 */

const ELEMENT_KEYS = ['elementType', 'transitionType', 'length', 'radius', 'r1', 'r2', 'cant', 'cantStart', 'cantEnd', 'speed', 'switchId']
const SWITCH_KEYS = ['id', 'switchId', 'kind', 'ports', 'name', 'label', 'number']

const pick = (o, keys) => {
  const out = {}
  for (const k of keys) if (o?.[k] !== undefined) out[k] = o[k]
  return out
}

/** The net as the worker takes it: { tracks, switches }. */
export function rideNet(tracks, switches) {
  return {
    tracks: (tracks ?? []).map(t => ({
      id: t.id,
      epsg: t.epsg,
      elements: (t.elements ?? []).map(el => pick(el, ELEMENT_KEYS)),
      ...(t.heights?.length ? { heights: t.heights.map(h => ({ station: h.station, z: h.z, ...(h.rv != null ? { rv: h.rv } : {}) })) } : {}),
    })),
    switches: (switches ?? []).map(sw => pick(sw, SWITCH_KEYS)),
  }
}

/** The tracks a way runs along, of the net's. */
export function tracksOf(net, route) {
  const ids = new Set(route.pieces.map(p => p.trackId))
  return net.tracks.filter(t => ids.has(t.id))
}
