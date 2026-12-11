# ride — the physical figures

`src/core/utils/ride/` · needs `common`

Prüfen › Physikalische Kennwerte ([decision 0015 of the suite](../../../../docs/decisions/0015-physical-figures.md)):
every way a train can run over the net, in both directions, the trains' speeds along it from the running time
simulation, and the figures of the reference coach and the reference wagon against limits the user sets. The search,
the figures and the suspensions are the core's (`@rail-across/core/ride`, in Rust: `crates/ride`, see
[its page](../../../../packages/core/docs/ride.md)); the runs are OSRD's simulation (`@rail-across/running-times`,
`sim/`), the trains OSRD's example vehicles (`@rail-across/vehicles`). This module runs both in a worker, off the
page's thread, and keeps the settings in the browser.

The simulation module lies beside the page in `public/sim/` (`npm run sim`, and the deploy). Without it the design
speeds stand in for the trains' runs, and the page says so.

## Files

| File | What it does |
|---|---|
| `rideJob.js` | `runRide(kind, payload, { signal, onProgress })`: one worker kept between requests; `kind` 'all' (every way and its figures), 'route' (one way with its curves) or 'vmax' (every track's highest speed); a request given up takes the worker with it. Rejects with `RideError` (`core_missing`, `internal`, `no_worker`) |
| `rideWorker.js` | The worker: loads the core's module and the simulation module beside the page once, runs the requests, tells the progress |
| `rideCompute.js` | The run itself, plain functions: the ways (`findRideRoutes`), for each the trains' runs and its figures (`evaluateRide`) |
| `rideProfiles.js` | The three runs of a way: the design speeds as the trains' limits — the passenger train's as they are, the fast freight train's capped at the wagon's top speed, the slow one's a share of them; a stretch without one filled with its lower neighbour; the vehicles (the high-speed train where the intercity is too slow) |
| `rideNet.js` | What the worker needs of the store's tracks and switches, none of their display geometry |
| `rideFindings.js` | The findings of all ways by place — same criterion, track and overlapping stretch —, with their ways and directions, the worst first; a way's worst figure |
| `rideSettings.js` | The settings per project in `localStorage`, over the core's proposals; read from and written to a file |
| `rideSpeedCompute.js` | `trackMaxSpeeds`: every way read for its highest speed (`maxSpeedRide`), laid back onto the tracks — on each at every metre the lowest any way and direction allows, with its criterion |
| `rideSpeed.js` | Per track the curve beneath the figures' points (`speedCurve`: never above a point, changing by `curveAcceleration`, 1.0 m/s², at most — v² by 2·a·Δs) and its stretches held, accelerating or braking; beside it each element's speed by the rule catalogue of Ril 800.0110 (`ruleMaxSpeed`, as the rulebook gives it, element by element); a way's speed curves for the diagrams, the model's laid along the whole way; how far the figures let trains run faster or slower, metre by metre |
| `ridePanels.js` | The bands of the diagrams: the curves each draws, its limits, the findings it tints |
| `rideSvg.js` | The diagrams as an SVG drawing to scale in millimetres: the bands chosen over a stretch of the way, millimetres per kilometre along it and per unit of each band |

## The page and the diagrams

`components/panels/ride/RidePage.jsx` starts the run, shows its progress and lists the findings by place and the ways
with their worst figure (the share of its limit); `RideSettingsForm.jsx` holds the limits, the vehicles, the trains and
the search. A click opens `components/RideOverlay.jsx` over the map — the way drawn on the map, a finding's stretch red
on it (`map/useRideOnMap.js`) — with `components/chart/RideCharts.jsx`: the curvature, the cant and every figure over the way under
each other, the limits dashed (in the switches' stretches, grey, the switches' own), what passes them tinted, what has no design speed hatched, the tracks' joints and names
along the top; panels shown and hidden by name. The wheel scrolls the overlay up and down, Shift + wheel (or a sideways
wheel) and the scrollbar under the drawing move along the way, Ctrl + wheel and the slider above it zoom. The place the pointer is over in the diagrams is a ring on the map, a
click on a red stretch takes the map to it and draws it red there. `RideExportDialog.jsx` gives them out as an SVG to scale: which bands, which stretch
(the whole way, the stretch in view, a finding with 200 m around it, or one typed in), the length scale and a height
scale for each band. The last run stays while the app runs
(`rideStore.js`); a net changed since is said.

**Höchstgeschwindigkeit ermitteln** (beside the run) reads every way for its highest speed and lists per track the
curve by the figures (its stretches held, accelerating and braking) and each element's speed by Ril 800.0110, the stretches where no speed holds every figure, and in sum how
far the figures let trains run faster, as fast or slower. Its diagrams add two bands to a way's: the highest speed by
the figures, metre by metre and as the curve beneath, and below it the rulebook's, element by element, with the figures' curve dashed, green where
the figures let trains run faster, red where slower — in the SVG export as well.

