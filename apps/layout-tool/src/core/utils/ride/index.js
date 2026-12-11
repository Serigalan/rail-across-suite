// ride — the physical figures of the layout (decision 0015 of the suite):
// every way a train can run over the net, the trains' speeds along it from
// the running time simulation, and what the reference coach and the
// reference wagon meet there against limits the user sets. The search and
// the figures are the core's (@rail-across/core/ride); this module runs them
// with the simulation in a worker and keeps the settings in the browser.
// See docs/modules/ride.md.

export { runRide } from './rideJob'
export { RIDE_PANELS, compareRuns, limitRuns, panelsFor, switchZonesIn } from './ridePanels'
export { speedComparison, speedTables, waySpeedSeries } from './rideSpeed'
export { RIDE_SVG_MM_PER_KM, RIDE_SVG_MM_PER_UNIT, rideSvg, rideSvgSize } from './rideSvg'
export { rideNet } from './rideNet'
export { groupFindings, worstOf } from './rideFindings'
export { loadRideSettings, mergeSettings, proposedSettings, saveRideSettings, settingsFromFile } from './rideSettings'
