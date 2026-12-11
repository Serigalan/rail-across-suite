// The layer `noise` (noise 1.0, decision 0016) as pure functions: the
// directions with their trains, the receivers, and what is wrong with them.
// The layer is the record's `noise`, { fields, collections } as the document
// has it; the noise barriers are the civil layer's (record.noiseBarriers).

/** The groups of trains, in their order: regional trains stop at every station, the others at none. */
export const GROUPS = ['regional', 'longDistance', 'freight']
/** The periods trains are counted in: the day 06:00–22:00, the night 22:00–06:00. */
export const PERIODS = ['day', 'night']
/** The uses a receiver may have. */
export const USES = ['detachedHouse', 'apartmentBuilding', 'commercial']

const EMPTY = { fields: {}, collections: { directions: [], receivers: [] } }

export const newId = () => globalThis.crypto.randomUUID()

/** The layer of a record, every collection there. */
export function domainOf(record) {
  const d = record?.noise
  if (!d) return EMPTY
  const cols = d.collections ?? {}
  return { fields: d.fields ?? {}, collections: { directions: cols.directions ?? [], receivers: cols.receivers ?? [] } }
}

/** Whether the layer holds anything: one that holds nothing is no layer of the record. */
const holdsAnything = (domain) => Object.keys(domain.fields ?? {}).length > 0 || Object.values(domain.collections).some(list => list.length > 0)

/** The record with the layer `domain` — without it where it holds nothing, as the document leaves it out. */
export function recordOf(record, domain) {
  if (holdsAnything(domain)) return { ...record, noise: domain }
  if (!('noise' in (record ?? {}))) return record
  const { noise: _n, ...rest } = record
  return rest
}

/** The domain with `obj` put into `collection`, in place of the one of its id. */
export function put(domain, collection, obj) {
  const list = domain.collections[collection]
  const i = list.findIndex(o => o.id === obj.id)
  const next = i < 0 ? [...list, obj] : list.map((o, k) => (k === i ? obj : o))
  return { ...domain, collections: { ...domain.collections, [collection]: next } }
}

/** The domain without the object `id` of `collection`. */
export const without = (domain, collection, id) => ({
  ...domain, collections: { ...domain.collections, [collection]: domain.collections[collection].filter(o => o.id !== id) },
})

/** The place a direction names a station by: its point of the register, an end by its mark. */
export const placeOfStation = (station) => (station.kind === 'end' ? { endMarkId: station.end.markId } : { operationalPointId: station.pointId })

/** The id a place names its station by. */
export const placeId = (place) => place?.operationalPointId ?? place?.endMarkId ?? null

/** No trains of any group. */
const NO_TRAINS = Object.fromEntries(GROUPS.map(g => [g, { day: 0, night: 0 }]))

/** A new direction from a station to a station, no trains yet. */
export const newDirection = (from, to) => ({ id: newId(), from: placeOfStation(from), to: placeOfStation(to), trains: structuredClone(NO_TRAINS) })

/** The direction the other way: its places swapped, its trains the same. */
export const reverseOf = (direction) => {
  const { name: _n, ...rest } = direction
  return { ...rest, id: newId(), from: direction.to, to: direction.from, trains: structuredClone(direction.trains) }
}

/** How many trains of a group pass in a period, 0 where none is stated. */
export const countOf = (direction, group, period) => direction.trains?.[group]?.[period] ?? 0

/** The direction with the count of a group in a period set. */
export function withCount(direction, group, period, n) {
  const count = { day: 0, night: 0, ...direction.trains?.[group], [period]: Math.max(0, Number(n) || 0) }
  return { ...direction, trains: { ...direction.trains, [group]: count } }
}

/** All the trains of a direction in a period. */
export const totalOf = (direction, period) => GROUPS.reduce((n, g) => n + countOf(direction, g, period), 0)

/** A new receiver of a use at a plane point. */
export const newReceiver = (use, [easting, northing], epsg) => ({ id: newId(), use, position: [round(easting), round(northing)], epsg })

/** A plane coordinate kept to the millimetre: a point set by a click is no finer. */
const round = (v) => Math.round(v * 1000) / 1000

/**
 * What is wrong with the layer: { errors, warnings }, each [{ collection, id,
 * code, params }] — a direction from a place to itself, or naming a station
 * the net no longer has, a direction without trains.
 */
export function checkNoise(domain, stations) {
  const errors = [], warnings = []
  const known = new Set(stations.map(s => s.id))
  for (const d of domain.collections.directions) {
    const at = (code, params) => ({ collection: 'directions', id: d.id, code, params })
    if (!known.has(placeId(d.from)) || !known.has(placeId(d.to))) errors.push(at('place_missing'))
    else if (placeId(d.from) === placeId(d.to)) errors.push(at('same_place'))
    if (!totalOf(d, 'day') && !totalOf(d, 'night')) warnings.push(at('no_trains'))
  }
  return { errors, warnings }
}
