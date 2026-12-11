# packages

Shared code: [`core/`](core/README.md) (the Rail-Data-Core in JavaScript, `@rail-across/core`, with its Rust crates
in `crates/` as one WebAssembly module), extracted from the Layout-Tool in phase 1 of the
[roadmap](../ROADMAP.md).

[`ui/`](ui/README.md) (`@rail-across/ui`) is the look of the suite as a library: colours, buttons, fields, dialogs,
lists and the shell of a tool, for every module's pages ([decision 0004](../docs/decisions/0004-ui-library.md)).

[`basemaps/`](basemaps/README.md) (`@rail-across/basemaps`) are the maps every module's map can lie on, shared by the
Layout-Tool and the Signalling-Tool.

[`plan/`](plan/README.md) (`@rail-across/plan`) is the plan export of every tool of the infrastructure editor: site
plan, scaled and schematic overview as PDF and SVG with the title block, the dialog and the preview, laid by the
kilometrage ([decision 0031](../docs/decisions/0031-plan-export-in-every-tool.md)).

[`working-copy/`](working-copy/README.md) (`@rail-across/working-copy`) is the local working copy of a variant in the
browser, one per variant, shared by the Layout-Tool, the Signalling-Tool and the suite's start page.

[`vehicles/`](vehicles/README.md) (`@rail-across/vehicles`) are the suite's vehicles as OSRD's RailJSON rolling stock:
the model, OSRD's example vehicles built in, and the catalogue on the project server — shared by the Fahrzeug-Editor,
the Fahrplan-Sim and the Fahrplan-Editor ([decision 0012](../docs/decisions/0012-operations-timetables-and-vehicles.md)).

[`running-times/`](running-times/README.md) (`@rail-across/running-times`) is a train's way over a variant's net, what
the physics needs of it, the stations along it, and the simulation module (OSRD's simulation core in Rust, `sim/`) —
shared by the Fahrplan-Sim and the Fahrplan-Editor ([decision 0011](../docs/decisions/0011-running-times.md)).

[`timetables/`](timetables/README.md) (`@rail-across/timetables`) are a project's timetables: their trains, the runs
of those over a variant's net, and the timetables on the project server
([decision 0012](../docs/decisions/0012-operations-timetables-and-vehicles.md)).

[`model3d/`](model3d/README.md) (`@rail-across/model3d`) is the way of every map tool to the 3D viewer, and the IFC
export the viewer offers: the variant's model, computed by the core
([decision 0018](../docs/decisions/0018-3d-view-and-ifc.md)).
