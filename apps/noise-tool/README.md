# Noise-Study-Tool

The tool of the layer `noise` ([decision 0016](../../docs/decisions/0016-noise-study.md)): a noise study of the
variant — the trains by direction and group, the buildings to be protected, and the levels the trains make there.

- **Zugzahlen** — a direction runs from a station or track end to another, over the way the running time finds; its
  trains by group (regional, long-distance, freight) by day (06–22) and by night (22–06). Regional trains stop at
  every station on the way, the others nowhere.
- **Schutzbedürftige** — a point set on the map on each building, with its use (detached house, apartment building,
  commerce/offices), which sets the limits it is judged by.
- **Ergebnis** — OSRD's reference trains run over each direction's way (the running time simulation, in a worker);
  from their speeds, with surcharges for tight radii and the cant deficiency, the emission at the rail on every 5 m
  of track, and the levels at the receivers by day and by night against their limits. A noise barrier of the civil
  layer (set in the Civil-Tool) lets nothing past. The computation is the core's (`@rail-across/core/noise`,
  `crates/noise`); see [its page](../../packages/core/docs/noise.md) for the model.
- **Annahmen** — the model's assumptions as the core proposes them.

It works as the Catenary-Tool does: on the variant's working copy in this browser, which every tool shares; it reads
the tracks of the core and the noise barriers of the civil layer and writes its layer alone; checking in, updating and
discarding as there.

```sh
npm run sim      # the simulation module into public/sim/ (else the design speeds stand in)
npm run dev      # beside a local project server (OLT_API_TARGET, default http://127.0.0.1:8787)
npm test
npm run build
```

| Path | What it is |
|---|---|
| `src/model/noise.js` | the layer as pure functions: directions and their trains, receivers, the check |
| `src/model/study.js` | a direction's way, where its regional trains stop, each group's run, the study of them all |
| `src/model/noiseWorker.js`, `studyJob.js` | the study off the page's thread, with the core's and the simulation's modules |
| `src/model/net.js`, `look.js` | the net on the map, the noise barriers beside their tracks, the colours |
| `src/Editor.jsx` | the tool: the rail, the panels, the working copy |
| `src/PlanView.jsx` | the map (MapLibre) with the suite's basemaps; in the settings under the map the button to the 3D viewer — the noise barriers beside the tracks —, with its IFC export ([decision 0018](../../docs/decisions/0018-3d-view-and-ifc.md)) |
