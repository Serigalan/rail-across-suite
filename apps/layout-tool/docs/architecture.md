# Architecture

## The whole

```
                     ┌──────────────── browser, or the desktop app's window ───────────┐
                     │                                                                 │
  npm run build ───▶ │  src/server   session, variants, working copy, service clients, │──▶ rail-across-server (Rust, SQLite)
                     │      │        3D window, server panels                          │      /api — behind Caddy, or in the
                     │      ▼                                                          │      desktop app's own process
                     │  src/core     store · shell · panels · overlays · map · hooks   │
                     │      │                                                          │
                     │      ▼                                                          │
                     │  src/core/utils   computing modules (no React, no store)        │──▶ the core's module (WebAssembly)
                     └─────────────────────────────────────────────────────────────────┘
```

- **`src/core`** — the store, the map and the panels.
- **`src/server`** — what talks to the project server: sign-in, variants, the working copy, the server's panels.
- **`server`** — the suite's project server at the root of the repository ([server](server.md)); **`optimizer/`**,
  **`crossover/`** — the Rust modules beside the page ([optimizer](modules/optimizer.md),
  [crossover](modules/crossover.md)); the suite's **`deploy/`** — operation.

One build (`vite build`, entry `src/main.jsx` → `dist/`; [decision 0003](../../../docs/decisions/0003-one-suite-one-server.md)).
It runs on the suite's server, or bundled with the project server in the desktop app (`crates/desktop`) — working
without a network is the desktop app's. (A local build that ran in the browser alone, without a server, went with
decision 0003.)

## Layers and their rules

| Rule | Held by |
|---|---|
| Server parts appear in core through the extension points of `core/extensions.js`, filled by `src/server/register.js` before the first render. | — |
| Code outside a module of `src/core/utils` imports from its `index.js` and nowhere else; a module of the core as `@rail-across/core/<module>`. | `tools/modules.mjs`, architecture test |
| The modules depend on each other without a cycle. | `tools/modules.mjs` |
| A module imports nothing of the interface (components, map, shell, hooks, store) — only the extension points, translations, palette and basemaps; the rulebooks are the core's. | `tools/modules.mjs` |
| Every module has a page in `docs/modules/`. | `tools/modules.mjs` |
| No module reads the store. | architecture test |

`npm run check` runs everything CI runs: lint, knip (dead code), unused translations, the module rules, the
docs, all tests, the build, and — where cargo is found — the Rust modules' tests.

## The computing modules

The computing code is cut into modules by subject. Each is a directory with an `index.js` (its public interface,
generated from what the rest of the app uses and kept by hand from there) and a page of its own. The model
modules — marked *core* — are the Rail-Data-Core: they live in the repository's `packages/core/src/`, and the
app imports them as `@rail-across/core/<module>` (roadmap, phase 1); their pages are in `packages/core/docs/`.
A core module never needs a module of the app. The others are the app's own, in `src/core/utils`. In dependency
order — each needs only modules above it:

| Module | Needs | Subject |
|---|---|---|
| [common](modules/common.md) | — | formatting, files, keyboard, user settings, chart axes, SVG paths, logo |
| [geometry](../../../packages/core/docs/geometry.md) *core* | — | planes and datums, elements, transitions, parallels, plane changes, chain invariants |
| [km](modules/km.md) | geometry | kilometrage lines, line names |
| [rules](../../../packages/core/docs/rules.md) *core* | geometry | rule catalogue DB Ril 800.0110, expression language, alignment checks, cant/speed/length limits |
| [splice](modules/splice.md) | rules | what a splice can change where the rules reject a curvature jump |
| [crossover](modules/crossover.md) | — | the search of the extended switch connection (the Rust module beside the page) |
| [optimizer](modules/optimizer.md) | — | splicing, its spacing, reconnecting, optimizing, the alignment fit (the Rust module beside the page) |
| [track](../../../packages/core/docs/track.md) *core* | geometry, rules | tracks, switch records and ports, heights, links, track ends, platforms, routes |
| [crossSection](../../../packages/core/docs/crossSection.md) *core* | geometry, track | cross section, superstructure, clearance contours |
| [switch](../../../packages/core/docs/switch.md) *core* | geometry, rules, track | switch forms, routes, symbols, crossings, switch connections, deletion |
| [topology](../../../packages/core/docs/topology.md) *core* | track | connection diagram |
| [schematic](../../../packages/core/docs/schematic.md) *core* | geometry, track | the schematic strip |
| [commands](../../../packages/core/docs/commands.md) *core* | crossSection, geometry, rules, switch, track | what the dialogs commit |
| [elevation](modules/elevation.md) | common, crossSection, geometry, rules, switch, track | Höhenplan rules, turnout planes, coupling on request, terrain |
| [plan](../../../packages/plan/README.md) *package* | geometry, rules, schematic, switch, track | plan export (PDF/SVG), the dialog and the preview, shared by every infrastructure tool |
| [exchange](modules/exchange.md) | elevation, geometry, rules, switch, track | RailJSON, Verm.ESN, ProVI, CSV, MDB, GND ASCII |
| [survey](../../../packages/core/docs/survey.md) *core* | commands, geometry, track | measured axes, reference axes, shift values, alignment fit |
| [ride](../../../packages/core/docs/ride.md) *core* | native | every way over the net, the physical figures of a reference coach and a reference wagon along it |
| [ride](modules/ride.md) | common | the physical figures run with the trains' runs in a worker, their settings in the browser |
| [pointCloud](modules/pointCloud.md) | crossSection, elevation, geometry, km, survey, track | point clouds |
| [project](../../../packages/core/docs/project.md) *core* | geometry, survey, switch, track | the record: format, settings, validation |
| [merge](../../../packages/core/docs/merge.md) *core* | geometry, project, survey, track | three-way merge, diff, carrying ids |
| [compare](modules/compare.md) | geometry, project, survey, track | two states of a project on the map |

`node tools/modules.mjs --order` prints the order of the app's modules from the code, `node tools/modules.mjs` in
`packages/core/` that of the core's.

**Why modules with a facade.** Before, `utils` was some 130 files side by side; what belonged together and what
another part of the app was meant to use could only be read from the imports. Now a module says what it offers
(`index.js`), what it needs is checked to be acyclic, and its page says what it does, how it computes and why.
Within a module files import each other directly; tests may reach inside any module.

**Costs and how they are kept small.** A facade makes an importer load the whole module. The bundler is told
the modules are free of side effects (`vite.config.js`, `treeshake.moduleSideEffects`), so unused re-exports are
dropped from the app and the worker bundles. Under plain Node (the project server) the whole module is loaded,
which is why every module must load without a browser — the ESM hook stubs the one Vite-only construct
(`import.meta.glob`). Worker entry files are never part of an index: a worker is started by URL from a file of its
own module, and a worker only the server build needs lives in `src/server` (the MDB worker).

## Data flow

1. **Start.** The NTv2 base grids are loaded first (hydration converts historic datums), then the store.
2. **Open.** A project — an infra-data-1.0 document (see [data format](data-format.md)) — passes `parseProjectsPayload` and comes out as the record, is
   hydrated (display geometry derived) and becomes the store's open project. The core's module holds it too
   ([decision 0005](../../../docs/decisions/0005-rust-computes-javascript-shows.md)).
3. **Edit.** A panel gathers input, calls a command (`@rail-across/core/commands`), checks the result against the rules and
   hands it to a store function. The store applies it immutably, applies consequences (turnout height coupling,
   route repair, end-mark pruning, length-governed curves) in the same undo step, notifies subscribers, writes the
   module only what changed (`holdProject`), and writes the project's document to where it is kept once it is
   committed (decision 0017). A command
   handed the open project's tracks or switches gets them from the module rather than across JSON.
4. **Save / share.** The working copy in IndexedDB — the project's infra-data-1.0 document, made by the module from
   what it holds —, checked in as a revision; the server validates it with the same code and stores it
   gzip-compressed. A file export is the same document.

## Off the main thread

| Worker | Why |
|---|---|
| `utils/optimizer/optimizerWorker.js` | splicing, reconnecting, optimizing, the alignment fit: searches that build a chain many times (up to seconds) |
| `utils/pointCloud/pointCloudWorker.js` | reading a chosen LAS/LAZ/E57 file's header and first points before it is loaded onto the server |
| `utils/crossover/crossoverWorker.js` | the search of the extended switch connection (a few hundred milliseconds to seconds) |
| `utils/ride/rideWorker.js` | the physical figures: every way over the net, three trains' runs along each and its figures (seconds on a large net) |
| `src/server/mdb/mdbWorker.js` | building, placing and transforming a whole MDB takes seconds |
| `src/server/cloud3d/tileWorker.js` | decoding and transforming point tiles for the 3D view |

## Conventions

| | |
|---|---|
| Coordinates | `[easting, northing]` in the track's EPSG plane; points in calculations `{ easting, northing, zone }` with `zone` the EPSG code |
| Bearings | degrees from grid north, clockwise (exchange formats: gon) |
| Radii | signed, positive = right-hand curve; `null` = straight; curvature κ = −1/R where an integrator needs it |
| Cant | mm, signed by the raised rail (positive raises the left rail); on arcs; transitions ramp linearly |
| Stations | m from a track's BEGIN; never stored on elements |
| Heights | m, top of the unraised rail, kept to 0.1 mm |
| Speeds | km/h in 5 km/h steps; 0 = unknown |
| Track ends | `BEGIN` (first element's start node), `END` (last element's end node) |
| Texts | always through translation keys; comments in English; decisions referenced by their reasons, not by number |

## Testing

- Unit tests next to every module file (`*.test.js`), run by Vitest under Node (no DOM).
- **Chain invariants** (`packages/core/test/chainInvariants.js`): every construction that builds or changes element
  chains asserts `expectValidTrack`, `expectSwitchCantAdmissible` and `expectSwitchRoutesCarved`.
- **Shared vectors** between JavaScript and the optimizer module (Rust): the rule expression language, the
  alignment check and transition lengths (`packages/core/constraints/tests/`).
- **Real data**: MDB, ProVI and point cloud excerpts in `src/core/test/fixtures/`; the PEK Halle–Könnern data set
  where present (tests skip without it).
- **Architecture tests** for layers, modules, colours in components and accessible buttons.
- The project server's API tests (`server/test/`) run against the Rust server over HTTP, on a database of their own.
- The Rust modules' tests (`optimizer/`, `crossover/`) run in CI, the module built for the app's tests too.

## Adding something

- A new computation belongs in the module of its subject; if something outside the module needs it, add it to
  that module's `index.js`. If it fits no module, add a directory with an `index.js` and a page in
  `docs/modules/` (the check requires both) and make sure the dependency order stays acyclic.
- What needs the project server goes to `src/server` and docks on through an extension
  point.
- A rule value belongs in the catalogue file, not in code; the optimizer module (`optimizer/`, Rust) reads the
  file the app bundles, and the shared vectors in `packages/core/constraints/tests/` hold its rule check to the
  app's.
- Write the reason for a behaviour into the module page's *Decisions* section.
