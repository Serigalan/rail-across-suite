# 0018 — The 3D viewer and the IFC export: one model, triangle meshes, the point clouds beside it

Status: **accepted** · computed in [`crates/model3d`](../../crates/model3d), the core's
[`model3d`](../../packages/core/docs/model3d.md), shown in the layout tool's 3D window
([`src/server/cloud3d`](../../apps/layout-tool/src/server/cloud3d)), opened through
[`@rail-across/model3d`](../../packages/model3d/README.md)

## Decision

1. **One 3D viewer, with the point clouds.** The model is shown in the 3D window of the layout tool, beside the
   project's point clouds (phase 13) — not on the map: no tool tilts its map any more. Every tool that worked with a
   3D map has a button *3D-Viewer öffnen* in its map layers instead (the Infrastruktur-Editor, the Signalling-Tool,
   the Catenary-Tool, the Noise-Study-Tool, the Baubetriebs-Sim, the Fahrplan-Editor's live map), opening the same
   window for the project (`../layout/#/cloud3d?project=…&variant=…`, one window per project). Each kind of the model
   — rails, sleepers, ballast, platforms, buffer stops, signals, masts, contact wire, walls, bridges — is shown or
   hidden on its own; the clouds are shown, and the points at a sleeper (40 cm to the side, 2 m above and below; left
   out unless asked for) may be left out, so that the surveyed track does not cover the model. A project without
   clouds opens the window with its model alone.
2. **One model, computed once, by Rust.** The model is `crates/model3d`, an operation of the core's module (0005):
   every track its axis in space — the alignment, the gradient (with the vertical curves reaching over a joint,
   decision 0019), the cant —, its two rails swept along it in their profile and turned by the cant, a sleeper every
   0.6 m — at a turnout its sleepers as *Weiche im Detail* lays them (WA to the ldS along the bisector, those before
   WA and behind the ldS; behind its ldS only where no other turnout's lie), the track's own left out there —, the
   ballast bed; the platforms in their section; buffer stops; signals with post and screen; catenary masts with their
   cantilever; the contact wire between its suspension points; noise barriers, retaining walls and bridge decks along
   their stretch. The viewer and the file are given the same objects; only the frame differs: the viewer's own plane
   and origin (`modelScene` with `plane`), the project's plane less a point near the middle for the file.
3. **Triangle meshes.** Every body is a mesh, in the viewer and in the file (`IfcTriangulatedFaceSet`), which every
   IFC viewer reads. The sleepers of a track are one shape placed many times — instanced in the viewer, one mesh in
   the file; a turnout's sleepers are one mesh.
4. **The file is IFC 4.3.** IFC4X3_ADD2: the project on its site, a railway (`IfcRailway`) and every track a part of
   it (`IfcRailwayPart`, TRACK) holding what stands along it, each object with its IFC entity — `IfcRail`,
   `IfcTrackElement` (SLEEPER, VEHICLESTOP), `IfcCourse` (BALLASTBED), `IfcSlab` (PLATFORM, BRIDGEDECK),
   `IfcSignal`, `IfcColumn` (MAST), `IfcCableSegment` (CONTACTWIRESEGMENT), `IfcWall` (NOISEBARRIER, RETAININGWALL) —,
   its colour, and the suite's id, plan status and track in a property set `RailAcross`. Every track's alignment is
   written as IFC 4.3 states it (`IfcAlignment` with its horizontal, vertical and cant layouts and their design
   parameters, and a polyline of its axis): the elements one to one as LINE, CIRCULARARC, CLOTHOID and BLOSSCURVE, the
   tangent polygon as constant gradients and parabolic vertical curves, the cant element by element. The plane is
   the file's projected CRS (its EPSG code), less a point near the middle (`IfcMapConversion`); heights as the tracks
   state them. Ids are made from the suite's by name: written again, a file keeps them.
5. **The export is the viewer's, and writes what it shows.** The IFC export is a section of the 3D
   viewer (*IFC*), no longer of each tool's map layers. The file holds the variant as the viewer shows it: the layout
   tool's state as it is edited, with what is not committed yet (0017), where its main window is open for the
   project; else the variant's checked-in head — the panel of another tool says so. Its settings, kept in the
   browser: the kinds of body written, the alignments or not, the state (everything, the existing, the final one,
   or a day — the construction stage), and the file's name. The file is saved as the browser saves a download, in
   the desktop app into its export folder.
6. **A track without a gradient has no height.** The viewer leaves it out; in the file it is written at height 0,
   and the report says so.
7. **Explanations behind the ⓘ.** What the viewer shows and what the file holds stand behind the ⓘ of the section's
   heading (`InfoTip` of the suite's look), not in the panel.
8. **IFC models of others beside the model.** The viewer's section *IFC* reads IFC files (2x3, 4, 4.3) with web-ifc
   (MPL-2.0, its WebAssembly module loaded the first time a file is read) and shows their bodies beside the model
   and the clouds, one mesh per colour, each file to be shown, looked at or taken out. A file with an
   `IfcMapConversion` is laid where it says, carried into the view's plane where its `IfcProjectedCRS` names
   another; one without is laid with its middle on the view's origin. Nothing of it goes into the project: it is
   there to compare, in that window.

## Why

- The model and the survey belong in one view: the planned track is judged against the clouds, a sleeper against the
  sleepers measured. The point cloud window has the camera for it — orbit, top view, walking along a track —, which a
  tilted map does not; the map stays the plan.
- One model for the viewer and the file: what is looked at is what is handed on, and a rule of the geometry — the
  cant's turn, a sleeper's place — is written once.
- Triangle meshes are what every receiver of an IFC file reads; a profile swept along the alignment
  (`IfcSectionedSolidHorizontal`) is IFC 4.3's own way, but few viewers draw it yet. The alignment is written with
  its design parameters all the same: that is what a planning tool takes up, and what few others can write.
- Writing what is shown keeps the export out of the commit's way (0017): a draft can be handed on as it stands.
- One place for the export, the viewer, where the model is looked at before it is handed on — with settings, instead
  of one button in every tool. The construction stage is a setting there, as a day.
- A model from another program (a bridge, a building, the existing plant) is judged where the planned model and the
  survey are.

## What it costs

- The model is looked at in a window of its own, not beside the tool's panels; from a tool other than the layout
  tool it shows what is checked in.
- No terrain under the model: the clouds are the ground where there are any.
- A track without a gradient has no true height: the viewer leaves it out, the file writes it at 0.
- A file of a large net is large: the sleepers of 30 km of track are some 30 MB of text.
- A tool other than the layout tool exports the checked-in state (the viewer's), no longer its own uncommitted
  changes; commit first.
- Reading IFC needs web-ifc: some 1.7 MB of WebAssembly and 3.6 MB of script, loaded only when a file is read.

## Open

- Turnouts as `IfcElementAssembly` (TURNOUTPANEL) with their blades; section insulators; the
  catenary's portals and headspans; tunnels and level crossings once the core has them.
- A vertical curve reaching over a joint in the file's vertical layout (on the map it is there); bridges as
  `IfcBridge` with their structure; the terrain itself (`IfcGeographicElement`, TERRAIN).
- Picking an object in the 3D viewer; the terrain where there is no cloud.
- The sleepers as mapped items (`IfcMappedItem`) where a receiver reads them, for smaller files.
