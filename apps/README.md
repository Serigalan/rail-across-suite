# apps

One directory per module with its own build, named after the module: `home/` (the suite's start page: the
sign-in, the user administration, the modules and the projects; the front page for everybody, and the local
version's service worker and start, [decision 0028](../docs/decisions/0028-front-page-and-local-version.md)), `layout-tool/` (the Layout-Tool, which was
the Open-Layout-Tool before it moved here in phase 0 — the alignment; the same build serves the Civil-Tool under `/civil/`, the
civil layer: platforms, surveys, the title block, [decision 0008](../docs/decisions/0008-core-and-layers.md)), `signalling-tool/` (the Signalling-Tool),
`simulation-tool/` (once the running times of the Fahrplan-Sim, now a page that leads on to the Fahrplan-Editor's
*Fahrzeit rechnen*, [decision 0011](../docs/decisions/0011-running-times.md)), `vehicle-editor/` (the Fahrzeug-Editor: the
suite's vehicles in OSRD's form, [decision 0012](../docs/decisions/0012-operations-timetables-and-vehicles.md)),
`timetable-editor/` (the Fahrplan-Editor of the Fahrplan-Sim: a project's timetables, trains from station to station, and a single train's running time computed in the same interface,
[decision 0012](../docs/decisions/0012-operations-timetables-and-vehicles.md)), `catenary-tool/` (the Catenary-Tool: the electrification,
[decision 0008](../docs/decisions/0008-core-and-layers.md)), `noise-tool/` (the Noise-Study-Tool: the trains by direction, the receivers and the levels there,
[decision 0016](../docs/decisions/0016-noise-study.md)), `capacity-sim/` (the Kapazitäts-Sim, the suite's own capacity simulation: headways and occupancy after UIC 406,
[decision 0013](../docs/decisions/0013-capacity.md), [roadmap](../ROADMAP.md) phase 4), `construction-sim/` (the Baubetriebs-Sim: the net construction stage by construction stage,
[decision 0007](../docs/decisions/0007-lifespans-by-day.md)) ([decision 0003](../docs/decisions/0003-one-suite-one-server.md)). An app imports packages, never another app
([decision 0001](../docs/decisions/0001-one-repository-one-licence.md)).

## The projects of the infrastructure and its tools

The projects of the infrastructure — creating, importing, exporting, who works on them, branching, renaming and
archiving variants, the templates — are managed once, on the suite's start page (`home/`, `#/infrastructure/<tool>`),
for every tool: the Layout-Tool and the Signalling-Tool now, the Catenary-Tool later. A tool has no start page of
its own. The suite asks it by its address what to do (`toolUrl` in `home/src/modules.js`):

| Address of the tool | What it does |
|---|---|
| `?project=<id>&variant=<id>` | works on the variant (the main one without `variant`) |
| `?project=<id>&variant=<id>&action=view` | shows its head, read-only |
| `?project=<id>&variant=<id>&action=history` | shows its revisions |
| `?project=<id>&action=compare&from=<a>&to=<b>` | compares two variants |
| `?project=<id>&action=merge&from=<a>&to=<b>` | merges a's changes into b |
| `?action=storage` | shows what the tool keeps in this browser (the Layout-Tool; the Signalling-Tool keeps only its chosen basemap) |

Every way back leads to `../#/infrastructure/<tool>`. A line to show there — a merge done, a link to a project
that is not there — goes in `sessionStorage` under `rail-across-notice`; the start page shows it once.

The Signalling-Tool hands `compare` and `merge` on to the Layout-Tool, which compares and merges the whole
project, its signalling with it.

## One look

Every app's pages are made of the suite's library, [`@rail-across/ui`](../packages/ui/README.md): its colours,
buttons, fields, dialogs, lists and the shell of a tool ([decision 0004](../docs/decisions/0004-ui-library.md)).
The start page and the Signalling-Tool use it; the Layout-Tool, whose look it takes, moves to it page by page.
