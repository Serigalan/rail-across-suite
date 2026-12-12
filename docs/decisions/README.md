# Decisions

Each decision that shapes the repository or the shared data has a record here: what was decided, why, and what it
costs. A record states the decision **as it holds now**: when a decision changes, its record is rewritten, and a
decision overruled goes. The records describe rail-across-suite 0.4, with which the repository's history begins;
the numbers of records folded into others (0022 into 0017, 0025 and 0026 into 0024) are not used again, so that
the numbers the code cites keep their meaning.

A record has up to three parts beside its reasons:

- **Decision** — what holds and is built;
- **Decided, not built yet** — what holds and is still to be built;
- **Open** — what is not decided yet, to be taken up again.

| No. | Decision |
|---|---|
| [0001](0001-one-repository-one-licence.md) | One repository, one licence (LGPL-3.0-only), only publicly viewable data, large data outside the history |
| [0002](0002-project-name.md) | The project's name: Rail-Across-Suite |
| [0003](0003-one-suite-one-server.md) | One suite on one server, signing in first, modules named by their task, one build, each part deployed on its own |
| [0004](0004-ui-library.md) | One look for every module, as a library (`@rail-across/ui`) |
| [0005](0005-rust-computes-javascript-shows.md) | What computes is Rust, what shows is JavaScript; the open project lives in the core's module |
| [0006](0006-the-format-rail-across-1.0.md) | The format rail-across-1.0: one model, versions that count, a door that checks |
| [0007](0007-lifespans-by-day.md) | Lifespans by day: one record for every state of the project |
| [0008](0008-core-and-layers.md) | The core and its layers: who writes what |
| [0009](0009-signalling.md) | Signalling after PlanPro and OSRD, its content a catalogue; the stations |
| [0010](0010-planpro-export-only.md) | PlanPro: export only |
| [0011](0011-running-times.md) | Running times with OSRD's envelope simulation, ported to Rust |
| [0012](0012-operations-timetables-and-vehicles.md) | The operation: timetables and vehicles of a project, in revisions |
| [0013](0013-capacity.md) | Capacity: the suite's own simulation, with conflict areas and binding elements |
| [0014](0014-construction-scenarios.md) | Construction scenarios in the Baubetriebs-Sim |
| [0015](0015-physical-figures.md) | The physical figures: the alignment judged by what a reference coach and a reference wagon meet on it, over every way |
| [0016](0016-noise-study.md) | The noise study: the trains by direction, the receivers, a simple model of the suite's own |
| [0017](0017-commit-before-keeping.md) | Kept only once committed: a change lives in the page until a commit puts it in the working copy; what a button confirmed is committed with it, what is edited in place waits for the commit at the panel's foot |
| [0018](0018-3d-view-and-ifc.md) | The 3D viewer and the IFC export: one model, triangle meshes, the point clouds beside it |
| [0019](0019-gradients-at-joints.md) | Gradients at track joints: the ends set by height and angle, every node a joint |
| [0020](0020-joining-elements.md) | Joining two elements: a straight and an arc by a transition, two arcs or two transitions by a straight |
| [0021](0021-turnouts-hold-their-branch.md) | A turnout's branch follows its main route, a gradient change in it on both; a crossover's area worked out anew |
| [0023](0023-reference-axes-with-design-elements.md) | Reference axes with their design elements and gradient, not points |
| [0024](0024-reconnecting-with-several-arcs.md) | *Korbbogen neu verbinden*: one arc or several between two straights, each with its radius range, cant, stretch, speed and transitions, optimized for the deviation from the existing axis or for the highest speed |
| [0027](0027-road-axes.md) | Road axes in the Civil-Tool: drawn as tracks are, their cross section, bridges over tracks and earthwork |
| [0028](0028-front-page-and-local-version.md) | A front page for everybody, and the suite once more in the browser alone (`/local/`, its server as WebAssembly) |
| [0029](0029-reconnecting-by-variants.md) | *Bestehende Elemente neu verbinden* by variants: many curves laid and checked, the fastest, the closest and a compromise offered, the work shared out among several workers |
| [0030](0030-point-clouds-in-the-local-version.md) | Point clouds in the local version: the browser is the server — the page prepares a delivery of up to 100 million points, the router keeps its row, the service worker reads its tiles |
| [0031](0031-plan-export-in-every-tool.md) | The plan export in every tool of the infrastructure editor, laid by the kilometrage; one title block per project, filled in by every tool; each tool draws its own objects on the sheet |

## Decided, not built yet

| Where | What |
|---|---|
| [0010](0010-planpro-export-only.md) | PlanPro: crossings and slips, the drawing (`layout.xml`), kilometres along lines |
| [0012](0012-operations-timetables-and-vehicles.md) | vehicles per project; target times; turnarounds from one train into another |
| [0013](0013-capacity.md) | the search for a free train path; studies of many runs as a job on the server |
| [0017](0017-commit-before-keeping.md) | the Fahrplan-Editor's commit labelled *Übernehmen* as in every other tool |
| [0028](0028-front-page-and-local-version.md) | the desktop app's templates in the local version |

## Open

| Where | What |
|---|---|
| [0002](0002-project-name.md) | the trademark; the container's media type registered |
| [0005](0005-rust-computes-javascript-shows.md) | the page's views in the document's terms; the rest of the JavaScript core |
| [0008](0008-core-and-layers.md) | rights per layer; sketches — once several disciplines work apart on one project |
| [0009](0009-signalling.md) | the values of Ril 819.0202 and Ril 483 |
| [0010](0010-planpro-export-only.md) | PlanPro's licence (RailPL); the stated values checked in a PlanPro tool |
| [0011](0011-running-times.md) | what is not ported from OSRD |
| [0012](0012-operations-timetables-and-vehicles.md) | connections; periodic patterns; delay scenarios and stochastic runs |
| [0014](0014-construction-scenarios.md) | speed restrictions at the site, works trains, a diversion's fitness |
| [0015](0015-physical-figures.md) | directional design speeds; friction in the vehicle models; the settings kept with the project |
| [0016](0016-noise-study.md) | the settings with the project; a barrier's height, ground and air, reflections; levels as a map; the layer in rail-across-1.0 |
| [0018](0018-3d-view-and-ifc.md) | turnout blades and insulators, portals in the model; a branch's gradient and bridges in the file; picking; the terrain without a cloud |
| [0019](0019-gradients-at-joints.md) | `angle` and `kink` in rail-across-1.0; a route's profile across a joint; a curve over a joint in the IFC file |
| [0021](0021-turnouts-hold-their-branch.md) | a turnout reaching into the next track; crossovers sharing a track; the plane put in on opening; *Übernehmen* on designed gradients |
| [0027](0027-road-axes.md) | a cross fall of the lanes; retaining walls on a road; the road in the plan and the 3D view; a road's own design rules |
| [0031](0031-plan-export-in-every-tool.md) | the schematic overview along the kilometre line |
