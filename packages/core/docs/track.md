# track — the records a project is made of

`packages/core/src/track/` · needs `geometry`, `rules`, `km`, `common`

Pure functions on the objects of a project record: tracks and their element chains, the vertical alignment
along a track, the switch record and its ports, links, marks at track ends, platforms, routes, and the
operations that split, join and reverse tracks. Nothing here reads or writes the store — that is what lets
the importers, the merge and the project server use the same code.

The module is the core's Rust crate `crates/track` ([decision 0006](../../../docs/decisions/0006-the-format-rail-across-1.0.md),
phase D): `index.js` calls it for every function, an argument that is a part of the project the module holds
crossing as its name (`native` holdProject). What stays JavaScript, measured: the small queries the pages ask
point by point, per signal or per frame — a point, an element or a height at a station, a switch's ports, a
label (`queries.js`, 47 functions held to the crate's frozen vectors by `queries.test.js`); through the module
the plan export of the PEK Bestand asked them 15,000 times and took 4.5 s, here 0.35 s —, the constants
(`constants.js`), ids drawn from the browser's randomness and a heading in the interface's language.

## Files

| File | What it does |
|---|---|
| `crates/track/src/model.rs` | Making, reversing and joining tracks; repointing switch ports after a split/join (`remapSwitches`); track labels and names |
| `crates/track/src/switch_model.rs` | What a switch record is: kinds, routes, ports (`portsOf`, `portTrack`, `portEnd`, `withPort`), the element mark that ties a route's elements to their switch |
| `crates/track/src/heights.rs` | The vertical alignment `track.heights`: stationing, interpolation, editing a point by two given values, splitting/joining/reversing heights, joint heights, vertical curves |
| `crates/track/src/heights.rs` | Height point spacing and the vertical datums (DHHN2016, DHHN92, EGM96, EGM2008) |
| `crates/track/src/ids.rs` | Ids, track type fields (line track / station track), switch numbering and designations |
| `crates/track/src/split.rs` | Splitting an element or a track at a point (straight, arc, clothoid), carving a switch route out of a track |
| `crates/track/src/merge.rs` | Runs of elements that are one element merged into one (`mergeChain`): pieces a carve left (switch deletion), or, with `equal`, consecutive elements alike in kind, radius (to 1 mm) and cant — the element table's merge |
| `crates/track/src/topology.rs` | Links: the node where one track ends and the next begins in another plane |
| `crates/track/src/topology.rs` | The state of every track end (switch, link, joint, buffer stop, boundary, open); which tracks continue from an end |
| `crates/track/src/end_marks.rs` | Buffer stops and planning-area boundaries at free track ends |
| `crates/track/src/bands.rs` | How a buffer stop and a boundary are drawn |
| `crates/track/src/platforms.rs` | Platforms anchored to a track by two stations; stationing helpers (`pointAtStation`, `stationOnTrack`, `pointOnElement`); carrying platforms when their track turns round or goes into another (`carryPlatforms`, `flipPlatforms`) |
| `crates/track/src/platforms.rs` | The platform dialog's fields and the record they make |
| `crates/track/src/routes.rs` | Routes: named runs of connected tracks with their own stationing |
| `crates/track/src/topology.rs` | The kilometrage of a track point against the project's kilometrage lines (`project.kmLines`), measured in the track's plane — on a line's design elements exactly, on its points between them (`crates/geom/src/km_line.rs`); `kmLineRuns` and `kmLineInPlane` for drawing a line and for holding a fetched one in its plane |
| `crates/track/src/groups.rs` | Grouping tracks by line or station for lists and assignment; the name of a line track from its kilometrage |
| `crates/track/src/status.rs` | Planning status (existing / new / removal) of tracks and switches |
| `crates/track/src/bands.rs` | Curvature, cant and speed bands over the station |
| `crates/track/src/groups.rs` | Matching tracks and switches against typed text |

## Tracks

A track is a chain of elements in one plane (`epsg`) plus metadata:

- **Identity and naming:** `id` (UUID), `name`, `trackType` (1 line track, 2 station track); a line
  track carries `lineNumber`, `lineName`, `side`; a station track `operationalPoint` (the id of its
  station, a point of the record's `operationalPoints`, decision 0006) and `trackNumber`. A new line track is named from the kilometrage of its middle (`km` module).
- **Use and rules:** `trackUse` (`siding`, otherwise main track), `lineCategory` only where the track
  overrides the project's.
- **Heights:** `heights` (below) and `heightEpsg`, the vertical datum (DHHN2016 by default).
- **Planning status** `status`: `existing` (Bestand), `new` (Neubau), `removal` (Rückbau) — drawn black,
  red and yellow on a plan as DB drawings read them. A switch without a status of its own takes it from its
  tracks: a turnout from its branch, a crossing from any road; *new* wins over *removal*.

The **station** along a track is the distance from its BEGIN (the start node of its first element). It is
never stored on elements: it is the running sum of the element lengths.

Splitting (`splitElementAt`, `splitTrackAtJoint`) cuts a straight into two collinear straights, an arc into
two arcs of its own radius and a clothoid into two clothoids of its own parameter — at a station, because a
clothoid's curvature runs with the station. A Bloss curve cannot be cut (its pieces would be no Bloss
curves); callers reject one first. `splitElementIn` cuts one element of a track in two and keeps the track whole — the same line, stations
and heights, one element more; it refuses a switch's element and a piece under 1 cm. The cut is computed in the plane, so the junction lies exactly on the
line. `joinTracks` is the inverse, and `mergeChain` makes the pieces one element again where they differ in
nothing but the cut; with `{ equal: true }` it merges any run alike in kind, radius and cant that meets
without a kink, the rest of the fields from the first (Entscheidung 378). Reversing a track flips every element (bearing + 180°, radii and cant
change sign, r1/r2 swap) and mirrors its heights.

After any split, join or reversal, everything that names a track end — switch ports, end marks — is
repointed through one remap (`remapSwitches`: a split sends a port to the half that holds its end; a fold
backwards swaps BEGIN/END). End marks and routes ride the same remap; see the store.

## Switch records and ports

A switch record has a `switchId` (UUID), a `kind`, a `formVersion` and its `ports`:

| Kind | Ports | Routes (ports they run between) |
|---|---|---|
| `turnout` | A (toe), B1, B2 | `main` A–B2, `branch` A–B1 |
| `crossing` | A, B, C, D | `main` A–C, `cross` B–D |
| `single_slip` | A, B, C, D | as crossing + `slip1` A–D |
| `double_slip` | A, B, C, D | as crossing + `slip1` A–D, `slip2` B–C |
| `link` | A, B | none |

`ports` is an object: `{ A: { trackId, endpoint }, … }` with `endpoint` `BEGIN` or `END` of that track.
Code reads it only through `portTrack(sw, port)` / `portEnd(sw, port)` and writes it through `withPort`, and
walks the ports of a record through `portsOf(sw)`, so a kind with more ports is one more table entry.

The elements of a switch's routes are separate tracks that carry a **mark**: `switchBranch: true`,
`switchRoute` (`main`, `branch`, `cross`, `slip1`, `slip2`) and `switchId`. Membership is decided by the id
alone (`elementBelongsToSwitch`) — never by the name, which is a display string the user may change and two
records may share. Name, form label and number are the switch's own; elements keep no copy.

`swapped: true` marks an outer-bent turnout whose branch became straight by bending: it is built as the
plain form with its routes swapped — the curved line is its branch (B1), the straight its through route
(B2) — and the line runs on over B1 (`turnoutLinePort`). Only the record can say so; the geometry at a joint
gives no sign.

`formVersion` freezes the form table a record was built against, so a later change of a form's
dimensions cannot silently move switches already drawn.

Switch numbers are the lowest free number in the project; designations are `switch.008` for turnouts and
`crossing.003` for the crossing kinds.

## Links

A track carries one plane, but a line does not stop where the survey changes coordinate system. Where it
does, the chain has to be cut — a bearing is grid-relative and a node a pair of grid coordinates, so the
elements of one system cannot be stationed in the other's grid. What joins the two chains can only be a
node, never a stretch (a stretch would have to lie in one of the planes): a switch record of kind `link`,
two ports, no routes, no elements, no form. OSRD has the same object and the export writes it.

Finding links (`findTrackJoints`): the two chains end at the same surveyed point stated in two systems,
which transformed into one plane differ by what the transformation gets wrong — measured 7 mm to 13 cm with
the BeTA2007 grid, 0.79–1.04 m without it. The tolerance is therefore 1.5 m, and since distance alone would
pair ends that pass close by, the tangents must also oppose within 2°.

## Track ends

`crates/track/src/topology.rs` gives every track end exactly one state: `switch` (held by a switch port), `link`, `joint`
(meets exactly one other free end on the same node, < 1 cm, same plane), `buffer_stop`, `boundary`, or
`open`. There is nothing in between: an end that merely comes close to something is open. Open ends are
what the topology view draws red. Ends are hashed into ~1.5 m cells so a project of a thousand tracks
compares each end with a handful of others.

**End marks** (`project.endMarks`) are records of their own naming an end like a switch port does
(`trackId` + `endpoint`): a `buffer_stop` (type 4/6/8/10 — for now a placeholder that only proposes the
brake length — and `brakeLength`) or a `boundary` of the planning area, which makes an open end
intentional. They are a collection and not a track field because tracks are split, reversed and joined in a
dozen places that already hand the switch ports a remap; a mark rides that remap, while a field would be
copied onto both halves of a split. A buffer stop is 2.20 m long and stands in the track; the brake length
lies between it and the track end. Only free ends carry marks; a port taking the end over removes it.
Either mark is a place a train may begin and end at, under its `name` (`endMarkName`, else made of kind, track
and end), standing before a buffer stop's face or on a boundary's end (`endMarkStation`); a boundary's `speed`
[km/h] is the speed a train crosses it at in a simulation, entering or leaving.

## Heights — the vertical alignment

`track.heights` is `[{ station, z, rv?, la?, reason? }]`, ascending in station, the first at 0 and the last
at the track's length:

- `station` [m] from BEGIN, `z` [m] the height of the top of rail of the **rail that is not raised** — in a
  curve usually the inner rail; the cant lifts the other one.
- `rv` [m] the radius of the vertical curve rounding the gradient change at that point.
- `la` [m] where the curve's *length* governs (20 m minimum): `rv` is then recomputed from the gradients
  either side whenever they change (see `elevation`).
- `reason` — why a gradient changes inside a turnout, which turns the rule's warning into "justified".

The heights belong to the track and are independent of its elements: re-shaping the elements does not
move them, only a change of length moves the stations behind it. A track without a gradient has no
`heights`; nothing fills them behind the user's back — they are stated, or read from the terrain on request.

The tangent polygon (`heightAt`) is linear between points. The built height (`gradientAt`) rounds each
gradient change with a parabola of curvature 1/R — what a vertical curve of radius R is at railway
gradients:

```
T = R·|i₂ − i₁| / 2                                   (tangent length)
z(x) = z_P + i₁·x + (x + T)²·(i₂ − i₁) / (4T)          for |x| < T, x = s − s_P
```

Editing a point in the Höhenplan table fixes two of its four values — station, height, gradient before,
gradient after — and solves the other two with both neighbours staying put (`solveHeightPoint`): e.g. given
both gradients, the point is the intersection
`s = (z_b − z_a + i₁·s_a − i₂·s_b)/(i₁ − i₂)`. Stations are kept to the millimetre and heights to 0.1 mm
(`roundHeight`), so a gradient between two points is right to 0.01 ‰ over a few metres. A point closer than
0.1 m to a neighbour is refused.

**Joints carry one height.** The end points of all tracks meeting at a node — the three ends at a turnout's
toe, two tracks laid end to end — are one point (`jointGroup` walks them across switch ports and same-node
ends); editing one edits all (`jointHeightUpdates`). Splitting a track inside a vertical curve gives each
half its piece of the parabola, so both still run at the built height.

**The ends are set by height and angle; joints carry one gradient where a train runs straight on**
([decision 0019](../../../docs/decisions/0019-gradients-at-joints.md), `crates/track/src/joints.rs`). A gradient's
first and last point state the angle against the horizontal there (`angle` [°], rising with the stations, in the
record and the document); with the point's height it sets the next point's. `settleEnds(before, after)` makes a
write whole: an angle written, an end's height or a station moved — the next point follows; the next point's
height written, a new end, none stated — the angle is read from the heights; a held point (locked, depending)
is not moved. `endAngleMisfits(tracks)` lists the ends whose angle puts the next point more than 0.5 mm off,
`fitEndAngles(tracks, which, keepAngles)` puts them right one way or the other.

At every node (`nodeEnds` in Rust: switch ports, link ports, ends on the same node) the ends are one height; the
gradient runs straight across where a train runs straight on (`through`): end to end, through a link, from a
turnout's toe onto its main route (`turnoutLinePort`), along a crossing's lines. `jointGradeUpdates(tracks,
switches, leaders, given)` gives what the tracks `leaders` (their heights `given` as just written) carry to every
end they meet — its height, through also its angle, its next point following, its station kept; a track of two
points carries it on to its other end. A point that is locked or depends on another is not moved. A joint whose
end point says `kink` marks a gradient change on purpose and carries the height alone; its `rv` (on every point
of the joint, as a height is) rounds it. `trackEnds(tracks, switches, track)` gives both ends of a gradient — the
angle stated and the heights', the point next to the end — and each end met with the height difference, the
gradient change crossing into it and its point next to the joint (distance, height, change, radius, tangent, how
far its curve reaches over). `joinedHeights(tracks, switches, track)` runs a gradient on into the tracks a train
runs straight on to (two points each side), so a vertical curve reaching over a joint is read on both:
`trackHeightAt` (the switch module's) reads heights on it.

## Platforms

A platform is anchored to one track by two stations (`startStation`, `endStation`) and a `side`. Its edges
are perpendicular offsets of the track axis: the front edge at 1.68 m (`frontOffset`), the back edge a
3.00 m width behind it. One edge distance for every height and cant — the graded tables belong to a later
design stage — but overridable. Vertically it is stated over the top of rail (`height` in mm: 380, 550 or
760), so its absolute elevation is the track's gradient at that station plus the height, and the two are
never kept side by side. The drawn polygon is derived on load and stripped on save.

**A platform goes where its track goes** (data model, case F3). Turned round, a track takes its platforms
along: one at 120–260 m on the left of a 400 m track is at 140–280 m on its right (`flipPlatforms`). Spliced
into another, a track hands over where the part the merged track keeps lies on it — `{ oldId, newId, from,
to, offset, flip }`, the merged station being `offset ± s` — and a platform that part holds whole is
re-stationed onto the merged track (`carryPlatforms`); one reaching into what the splice re-shaped goes, as when
elements are deleted. Either way it stands where it stood, edge for edge, which the tests check point by point.

## Routes

A route is a named run of connected tracks — over joints, links and switch routes — with its own stations
from 0 in its direction. It stores **only its name and its track ids in running order**; which way it runs
each track follows from where consecutive tracks meet (`resolveRoute`), so turning a track round leaves the
route right. Two consecutive tracks that do not meet, or a track that is gone, are a gap the route reports.
When a track of a route is split, joined or deleted, the store replaces it in the same step by the tracks
now lying there, in order along the old one (`repairRoutes`, by geometry, as the merge carries platforms).

## Decisions

- **The switch id is the link, the name is a label.** Comparing names joined elements of different
  turnouts once two records shared one.
- **Ports are one object on the record** (`ports.A`), read and written through three functions, so the
  storage form is in one place.
- **End marks, routes and switch ports follow tracks through one remap**, not by copying fields.
- **One height per joint.** Three ends of a turnout are one point on the ground.
- **Heights are the track's own, on the unraised rail**, and never invented — a gradient is stated or
  requested.
- **Planning status in three colours** as on a DB drawing; time stages are variants, not years on tracks.

## Tests

Next to the files (`trackModel`, `heightUtils`, `trackSplitUtils`, `trackLinkUtils`, `topology`,
`topologyOnFrom`, `trackEndMarks`, `routes`, `platformUtils`, …), plus `src/core/test/switchEnds.test.js`
and the chain invariants in `packages/core/test/chainInvariants.js`.
