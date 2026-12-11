# model3d — the 3D model of a variant, and its IFC file

`packages/core/src/model3d/` · needs `native`

The model the 3D viewer shows and the IFC export writes ([decision 0018](../../../docs/decisions/0018-3d-view-and-ifc.md)):
one model, computed by Rust (`crates/model3d`); `index.js` calls the core's module. The map's side —
three.js on MapLibre, the panel, the download — is `@rail-across/model3d`.

| Function | What it answers |
|---|---|
| `modelScene(project, { day, domains, plane })` | with `plane: { epsg, origin }` the model in that plane, in metres from its origin, `plane` in place of `origin` — the 3D viewer's; without, the model for a map: `{ origin: { lng, lat }, objects: [{ id, source, kind, name, track, status, draped, color, positions, indices, instances? }], counts, notes }` |
| `decodeScene(scene)` | the same with `positions` a Float32Array, `indices` a Uint32Array, `instances` a Float32Array or null |
| `writeIfc(project, { day, domains, now, version, fileName, kinds, alignments })` | the IFC 4.3 file: `{ text, counts, notes }` — `kinds` the kinds of body written (absent: all), `alignments` false without the alignments; a track with neither has no part |

`project` is the record — the one the page holds crosses as a marker — or an infra-data-1.0 document. `domains`
(`{ signalling, electrification }`, as the page holds them) are shown instead of the record's: what a tool edits and
has not committed. `day` leaves out what does not stand then — a day (`YYYY-MM-DD`), `existing` (before anything is
built), `final` (once all is).

## The objects

| Kind | Made from | Body | IFC |
|---|---|---|---|
| `rail` | a track, per run of one rail profile | the profile of `crossSection` swept along the axis, turned by the cant about the low rail | `IfcRail` RAIL |
| `sleepers` | a track, per rail and sleeper type | a box of the sleeper's size every 0.6 m from 0.3 m, under the rail, turned by the cant; none where the track is a turnout's branch (toe to ldS) | `IfcTrackElement` SLEEPER |
| `ballast` | a track | from the sleepers' underside, 0.4 m beyond their ends, 0.3 m deep, flanks 1 : 1.5, turned by the cant | `IfcCourse` BALLASTBED |
| `platform` | a platform | its section (`platformSection`) along its stretch, level | `IfcSlab` PLATFORM |
| `bufferStop` | an end mark of kind `buffer_stop` | a box 2 × 1 × 1.2 m 0.6 m inside the track's end | `IfcTrackElement` VEHICLESTOP |
| `signal` | a real signal at a station | post to 4.4 m, screen 0.6 × 1.4 m, at its offset (3 m without one) | `IfcSignal` VISUAL |
| `mast` | a catenary mast | 0.3 m square to 8 m, at its offset (3.3 m without one); a cantilever at 6.6 m to over the axis, a dropper to the wire — not on a portal or headspan | `IfcColumn` MAST |
| `contactWire` | a contact wire's suspension points on a track | a tube of 4 cm through them at their height (5.5 m) and stagger | `IfcCableSegment` CONTACTWIRESEGMENT |
| `noiseBarrier` | a noise barrier | 0.2 m thick at its offset, from 1 m under the top of rail to its height over it | `IfcWall` NOISEBARRIER |
| `retainingWall` | a retaining wall | 0.5 m thick at its offset, from 0.5 m under the formation (0.8 m under the top of rail) to its height over it | `IfcWall` RETAININGWALL |
| `bridgeDeck` | a bridge | a deck 8 m wide and 1.2 m deep under the formation, along its stretch | `IfcSlab` BRIDGEDECK |

The axis is sampled at most 10 m apart, in an arc so that the chord misses it by 5 mm at the most (0.5 m at the
least), at every element's end and where the superstructure changes. Its height is the gradient's (`trackHeightAt`:
its vertical curves, those reaching over a joint from the track beyond included — decision 0019; a turnout's
branch has a gradient of its own); a track without a gradient has height 0 and is `draped`: the 3D viewer leaves
it out (a map would lay it on the terrain, its rails' top as high over the ground as its ballast is deep). For every
track with a gradient the map's model has a corridor (`corridors`: per sample x, y, the ballast's bottom less 5 cm,
half the width out to its foot and 0.3 m more), where a terrain would give way. What stands at a station on a track the model has not is noted (`not_written`, `no_track`); so is an object
in the plane (`anchor: plane`).

## The frames

The 3D viewer's: the plane and origin it states (`plane`). The map's: Web Mercator around the middle of the tracks' starts, in metres as they are at its latitude, heights in
the same units — a point of any plane is carried there through WGS84, a profile across the track scaled by the
frame's metre where it is. The file's: the plane most tracks are in, less that middle rounded to 100 m; tracks in
another plane carried into it.

## The file

IFC4X3_ADD2 as decision 0018 states it: the project, its site, a railway, a part per track; the objects in their
track's part with a property set `RailAcross` (`Id`, `Status`, `Track`); every track's `IfcAlignment` with its
horizontal segments (the elements, IFC's radius positive to the left, 0 for a straight), its vertical ones (the
tangent polygon: constant gradients between the vertical curves, each a PARABOLICARC of tangent length rv·|Δg|/2, its
radius positive in a sag), its cant ones (element by element, the raised rail's height over the axis, a Bloss
transition's as BLOSSCURVE), each layout closed by a segment of no length; the plane as `IfcProjectedCRS` with an
`IfcMapConversion`. GlobalIds are made from the suite's ids by name.

The file is checked against the schema and its rules with IfcOpenShell (`ifcopenshell.validate --rules`):
`RA_IFC_OUT=<file> cargo test -p rail-across-model3d` writes the test project's.
