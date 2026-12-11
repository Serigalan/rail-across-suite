// elevation — the vertical alignment as a whole: the HP.* rules of the
// catalogue, points depending on others, the tracks meeting at a joint —
// end to end, through a link, at a turnout — one height and one gradient,
// ground heights, and the profile along a route.
//
// This file is the module's public face: code outside src/core/utils/elevation/
// imports from here and nowhere else (tools/modules.mjs). What is not listed is
// the module's own business. See docs/modules/elevation.md.

export { fillHeights } from './elevationFill'
export { chosenTerrainSource, sampleHeightsWithSource, terrainSourceLabel, terrainSources } from './elevationSource'
export {
  checkVertical, lengthGovernedRadii, projectLineCategory, regelwertRadius, regelwertSpans, regularVerticalRadius, verticalFindings,
} from './gradientCheck'
export { routeElements, routeFindings, routeProfile, routeStationOfPart, trackAsRoute } from './routeProfile'
export {
  addDependentAt, DEPENDENCY_MODES, heightLinks, heightRoles, releaseDependency, setDependencyMode, turnoutMarks, withDependentHeights,
  withoutTurnoutRules,
} from './dependencies'
export { lockBreach } from './heightLocks'
export { jointFindingCount, trackJoints } from './joints'
export { turnoutAreaInWorker } from './turnoutAreaJob'
