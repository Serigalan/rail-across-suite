# elevation — the vertical alignment as a whole

`src/core/utils/elevation/` · needs `track`, `rules`, `switch`, `crossSection`, `geometry`, `common`

The `track` module keeps a track's height points and the arithmetic along one track. This module is what
ties heights to everything around them: the Höhenplan rules of DB Ril 800.0110 (HP.*), points depending on
others, the tracks meeting at a joint — end to end, through a link, at a turnout or crossing — one height and,
where a train runs straight on, one gradient (decision 0019), the profile along a route, and ground heights
from terrain models.

## Files

| File | What it does |
|---|---|
| `gradientCheck.js` | HP.LN (gradients) and HP.AR (vertical curves) applied to a track; the Regelwert radius; radii governed by a curve length |
| `dependencies.js` | Points depending on others and how (`withDependentHeights`, run by the store); `addDependentAt`, `dependOn`, `setDependencyMode`, `releaseDependency`; `heightRoles`, `heightLinks` for the profile; `withoutTurnoutRules`, what a project loses as it opens |
| `heightLocks.js` | Locked height points: `lockBreach`, what a write would change that a lock holds — the store refuses it |
| `routeProfile.js` | The profile of a route — its tracks' points over route stations — and a track as a route of one part |
| `elevationSource.js` | Ground heights: registered point sources (DGM1 via the service in the main build), DGM5 tiles, MapTiler tiles |
| `elevationFill.js` | Keeping joints at one height when tracks are re-read from the terrain |
| `joints.js` | A gradient's two ends (decision 0019): the height and angle they are set by, each track end met there judged — one height, one gradient where a train runs straight on, a marked change rounded as HP.AR.01 asks, the curves either side clear of each other (`trackJoints`, `jointFindingCount`) |

## Heights are design values

A gradient is **stated** — typed, imported, or read from the terrain **on request** in the height profile —
and never filled in behind the user's back. A track without one shows an empty profile with the button for
it; in the cross section such a track stands, greyed and labelled "no gradient", 20 cm above the ground at
its axis — a stand-in that is never stored. The reference is the top of the rail that is not raised (see
`track`).

## Höhenplan rules (`gradientCheck.js`)

The catalogue judges two kinds of object:

- the **stretch** between two height points (scope `gradient`): its gradient on the tangent polygon —
  HP.LN.01 on open line, HP.LN.02 in station tracks with stops or stabling (the whole station track counts,
  every planning as new construction), HP.LN.03 minimum gradient in tunnels (in the catalogue; tunnels cannot
  be stated yet). A "soll" value not kept is a warning.
- the **gradient change** at an inner point (scope `vertical_curve`): whether it is rounded (HP.AR.01), the
  length (HP.AR.02) and radius (HP.AR.03) of the curve, overlapping curves (HP.AR.04), changes in cant ramps
  (HP.AR.05) and in turnouts (HP.AR.06, HP.AR.07).

What a rule needs beyond the heights comes from the track: line or station track, main track or siding, the
line category (the track's own, else the project's, else *main line*), and from the elements under the
curve their design speed and whether it lies in a turnout, a track connection or a cant ramp. Gradients and
gradient changes are judged to 0.01 ‰ and lengths to the centimetre — a stretch drawn at exactly 12.5 ‰
must not warn because of floating point.

How the radius table (Tabelle 12) is read, with v the largest design speed under the curve (without one,
length and radius stay unchecked):

| Radius r_a | Result |
|---|---|
| > 25 000 m | error (maximum) |
| < Regelwert `0.4·v²`, at least 2 000 m (above 230 km/h 22 500 m) | warning |
| < Ermessensgrenze `0.25·v²`, at least 2 000 m (above 230 km/h 16 000 crest / 14 000 sag) | approval |
| < Zustimmungswert `0.16·v²` crest, `0.13·v²` sag | error |

The curve must be at least 20 m long (Regelwert); in track connections up to 80 km/h and a gradient change
≤ 4.5 ‰, 10 m with r_a ≥ 2 000 m suffice. No rounding is needed up to a change of 1 ‰, on sidings and in
track connections up to 4.5 ‰; a missing necessary curve is an error, a superfluous one a hint. A *track
connection* is a track running into a turnout at both ends and at most 20 m long between the turnouts (the
turnout's own branch elements not counted). Gradient changes in cant ramps and turnouts are hints, below
the Regelwert warnings; inside a turnout area (WA to ldS) a change is a **warning to be justified**
(HP.AR.06, the `reason` on the height point turns it into "justified"), and a curve there below the
Regelwert is an **error no justification removes** (HP.AR.07).

**Regelwert button** (`regularVerticalRadius`): R from Tabelle 12 at the design speed, at least as large as
makes the curve 20 m long, at most 25 000 m, rounded up to full 100 m; where HP.AR.01 wants no curve it is
removed. Where the 20 m govern rather than the table, the point records that length as `la`; from then on
the store recomputes R on every change of an adjoining gradient (`lengthGovernedRadii`: the smallest radius
with `l_a ≥ la`, not under the Regelwert, rounded up to 100 m) until a radius is typed by hand.

## A turnout

A turnout's branch follows its main route (decision 0021): its three track ends at the toe are one height, the
main route runs on in the approach's gradient — the joints below —, and the branch takes the main route's, a
gradient change within the turnout included. The main route is
the turnout's line route (`turnout_line_port`): the track it was laid on — a turnout laid on an arc keeps the arc
as its line route (`swapped`), so the arc keeps its gradient. From WA to the ldS the branch lies in the plane the
main route's sleepers span, cant included: after every write that touches a turnout's tracks the store
(`withTurnoutGradients`, the core's `turnoutGradientUpdates`) takes the branch's points there away and puts a
point at WA and one on the ldS at the plane's heights (`branchPlaneHeight`), and between them one for every
point of the main route: where the main route's normal through it meets the branch, its vertical curve's radius
the same, its height the same without cant and lifted by `u · y / 1500` with it (`planeFrom`: the cant over the
distance between the two tracks there); a point locked or depending on another stays. The branch's points are
the turnout's — shown only in the profile and the table, their radius too (`heightRoles` kind `turnout`,
`turnoutHeldSpans`). Every point from WA to the ldS, on either route, is marked *W* in the profile and the table
(`turnoutMarks`); a gradient change there is HP.AR.06's warning and HP.AR.07's radius on both routes. A branch leads nothing across its turnout: written, its end
at the toe takes no other track with it (`jointGradeUpdates`), the turnout puts it back. A track the turnouts of
a crossover hold from both ends gets its gradient from both main routes; between the two ldS it runs straight,
and as steep as the two main routes make it — said under *Achsinformationen* (`ldsStretch`: the gradient there
and the change at each ldS), evened out with *Weichenbereich bearbeiten* (below). The heights a track is built at
— cross section, 3D view, IFC file — are its gradient's (`trackHeightAt`, the core's).

What stays of the turnout is the area the rules call one (`switchBodySpans`): from the toe (WA) to the last
through sleeper (ldS), the distance the form states behind the switch end (WE), or up to WE where it states
none. A gradient change in it is a **warning to be justified** (HP.AR.06, the `reason` on the height point
turns it into "justified"), a curve there below the Regelwert an **error no justification removes**
(HP.AR.07). The sleepers lie along the **bisector** of main route and branch, sleeper k at `s_k = 0.3 + 0.6·k`
m from WA (`crates/switch/src/sleepers.rs`); the plane they span — the main route's gradient tilted by its
cant, `z_Q = z_P + g·a + u/1500 · y` — is what a point depending on another "as an ldS" reads (below).

**Dependencies** (`dependencies.js`, decisions 385, 390, 392). A height point may follow another: `depId`
on it names the point it follows (by `id`, which stays with the point however its track is split or
joined), `depMode` the way — offered (`DEPENDENCY_MODES`): `lds` the source's cant over the offset across
(`planeFrom`: z + u/1500·y), `continueBefore` / `continueAfter` the gradient of the source's track on the
stretch before / after the source, carried on over the run to the point (on another track: its foot along
the source's; the point itself is not the source's neighbour — next to it, the line runs on to the point
beyond; a side without a point takes the other's gradient). Still read, no longer offered: `wa` the same
height and `continue` (the side away from the point). A point that follows is shown only. The store runs
`withDependentHeights` after every write: links to points gone are dropped, every height that depends on
what it changed is worked out again, every source before what depends on it. A ring is left as it is;
`dependOn` refuses to make one.

In the profile's point view (**Punkt**, decisions 386–387) a click on a point in the graphic opens it: its
station, height, curve (with the Regelwert offered, `regularVerticalRadius`) and reason to edit, its facts
(track, gradients, lock, role) and its dependencies, each linked point a link — selected where it is on show,
else its track's profile opened on it —, and the tools: the way a point is to depend and the pick on the map
(`addDependentAt`: a height point clicked — every track's are on the map while picking — or a place on a
track, the point there within 0.5 m or a new one), the way each dependency goes changed in place, and an ×
behind every dependency (`releaseDependency`). While the profile is open its height points are on the map
too: blue, the selected one red, what it depends on yellow, what depends on it green (decision 389,
`map/pick.heightPointAt`). The rules summary stands beside the tabs, the same in every view (decision 388);
a click on it opens the lower tab **Achsinformationen** (`ElevationAxisInfo`): the Höhenplan rules
(`GradientFindings`) and *Gradientenenden* (`TrackEndsSection`) of every track on show, which stood in the
panel before. Selection, lock and delete are the point view's, which edits several points selected in the
graphic together.

Under the map tab (**Lagekarte**) the heights are read on the map as well: a height point hovered tells its
track, station, height, the gradients either side, its curve, its angle at an end and what holds it; a track
on show hovered tells the station and the height built there (`trackHeightAt`), the section's cursor
following. A double click on a track on show adds a point there on the line between its neighbours
(`insertHeightPoint`, as the double click in the section) and opens it in the point view; the map's own
double-click zoom is off while the tab is open.

A project as it opens loses what no rule reads any more (`withoutTurnoutRules`): a turnout's `toeLead`, a
point's `free`.

**Locked points** (`heightLocks.js`, decision 382). A point with `locked` keeps its height and its station:
the profile and its table show it only (a lock column toggles it; deleting it asks first and takes the lock
with it). The store calls `lockBreach` after every write — dependencies done — and refuses the write,
said in the step notice, where a locked height went or changed. A write that reshapes the tracks may move a
locked point along them (the alignment comes first); its height stays. `setHeightsForTracks(…, { unlock:
true })` lets a write take locks away.

## Weichenbereich bearbeiten (`TurnoutAreaPanel.jsx`, decision 0021)

The panel *Höhenprofil* has two pages beside its track list: *Höhendaten laden* (the terrain fill) and
*Weichenbereich bearbeiten*. There a crossover is picked — from the list of the project's crossovers
(`crossoverTracks`: two turnouts whose branches are one track) or by a click on its connection — which brings
its five tracks: the connection and, at each turnout, the track before WA and the main route after it.
Each crossover is worked out by itself (the list names every one): a boundary on each of its four tracks, on a
track it shares with another crossover — two turnouts' main route, the short track between two toes — no further
than before that one's turnout (`farthest` from `crossoverGroup`, else the error `boundary_far`); the turnouts
beyond keep their heights. An approach too short for two new points (the track between two toes, say of 16.8 m) is met in the planes: the turnout's line and the boundary's meet halfway, the change below 1 ‰ there.
With *Verbundene Weichenverbindungen gemeinsam berechnen* the crossovers that share one of those tracks are
worked out together (`crossoverGroup` with `together`); a shared track then takes no boundary. A boundary
stands 100 m from WA (as far as the track goes or the next turnout lets it), moved by a click on the map or
typed; beyond it nothing changes, at it height and angle stay. Set: how far each turnout may be raised or lowered (50 mm,
per turnout or for both), the most new points a track may get (8), the gradient change allowed per point (20 ‰)
and how far before each ldS the plane is read (11 m). *Berechnen* asks the core (`turnoutArea`,
`crates/switch/src/turnout_area.rs`); the points between the boundaries go and the heights are worked out in
three steps, each a convex problem with linear conditions solved by SLSQP:

1. **The plane.** Each turnout's main route lies straight from WA to the ldS, the branch in its sleeper plane,
   raised no more and lowered no more than set for it (the two set apart per turnout, else one value for all)
   against the existing axis (*Bestandsachse*, where one with heights lies
   along the track, `shiftValues`) or the gradient as it is. Both turnouts lie in one plane, nearest the heights
   at each ldS and the set distance before it on both main routes and near the gradient the line has from
   boundary to boundary. Two planes across a shared track meet as a crossover's two ldS do — halfway, the change
   as small as its length asks —: from the first where the track is shorter than 101 m, else once its approach
   finds no room between them.
2. **The connection.** It runs on at each ldS with its turnout's gradient. In one plane it runs straight
   through; where the lifts do not allow one plane and the ldS lie 5 m apart or more, a change halfway between
   them below 1 ‰ (HP.AR.01), from 20 m on one with its curve at the Regelwert within the two ldS. Overlapping
   ldS are normal: all three tracks are coupled there, which one plane keeps.
3. **The approaches.** On each of the four tracks new points join the gradient at the boundary to the plane at
   WA (on the main route at the ldS): each changing the gradient no more than set, its curve at the Regelwert
   of the speed where it lies (`regelwertSpans`) and out of a stretch that asks for more, at least 20 m long and
   beside the next one's (HP.AR.02–HP.AR.04), clear of the boundary and of curves beyond it that reach in, none
   reaching into the turnout (HP.AR.06); the heights nearest the existing axis. Knots on a grid (40 m apart or
   more), coarser where that finds nothing, else two knots wherever they fit best; then moved as long as the
   heights come nearer, and a knot changing the gradient by less than 0.1 ‰ let go.

Where no plane keeps the lifts and *Neigungswechsel in der Weiche zulassen* is on (the default), each turnout may
take one change on its main route halfway between WA and the ldS (before the other ldS where the two overlap),
its curve at the Regelwert within them (HP.AR.06, a warning): solved with the planes, held to the lift curve and
all (solved again with the curve the last solution gives until it stays). The connection takes it on the same
sleeper, the cant's share added; the approach before WA joins the gradient at WA. The result names each change.

**Under several lifts.** The steps decide one after the other — the planes, the approaches, a track coupled where
its approach finds no room, a change in the turnouts —, and which fails first depends on the lifts allowed: in a
test a tighter limit took another way and found a worse answer or none, although the one found under a looser
limit kept it. So the search is run under the lifts asked, under each of 400, 200, 100, 50 and 25 mm below them
(each turnout's way kept where it asks less) and once without any, and of the answers whose turnouts keep the lifts
asked (`liftUp` / `liftDown` from WA to the ldS) the one with the least deviation is taken — seconds, in a worker
(`turnoutAreaWorker.js`).

What it found is listed: per turnout its gradient, how far it was raised or lowered at WA and the ldS and a change in it, the
connections, per track the new points and the largest deviation — the new gradient as written, its curves and
all, against the existing axis or the gradient as it was (not the tangent polygon of the knots, which lies off a
curve by up to T² / 2R). Where nothing fits it says why: the least lifts
with which the turnouts would lie in their planes (those set, up and down, scaled up as little as it takes, to the millimetre), on which track no approach reaches the plane (and how long it is), or a
locked point in the area. *Übernehmen* writes the five tracks as one step, every new point rounded as the rules
ask (`regularVerticalRadius`).

## The ends and the joints (`joints.js`, decision 0019)

**The ends are set.** A gradient's first and last point state their height and the angle against the
horizontal there (`angle`, degrees, positive rising with the stations); the next point inwards takes the
height that follows from them. The store keeps it so with every write (`withSettledEnds`, the core's
`settleEnds`): an angle written, an end's height or a station moved — the next point follows (where it is
locked or depends on another, the angle is read from the heights instead); the next point's height written,
a new end, an end that states none — the angle is read from the heights. A track of two points has one
gradient: an angle written at one end sets the other end's height. *Gradientenenden* (under *Achsinformationen*) takes
the angle typed.

**A file asks.** Where a file brought in — opened or imported — states an angle that puts the next point more
than 0.5 mm off its height (`endAngleMisfits`), a dialog lists the ends (track, end, the angle stated and the
one of the heights, how far off) and asks: *Anpassen* — height and angle of the end hold, the next point takes
the height they give —, or *Nicht anpassen* — the heights stay, the angle is read from them
(`resolveAngleMisfits`, one undo step either way).

**Every node is a joint.** Wherever track ends meet — end to end, through a link, at a turnout's or
crossing's node — they are one height. The gradient runs straight across where a train runs straight on
(`through`): end to end, through a link, from a turnout's toe onto its main route, along either line of a
crossing or slip; a turnout's branch and a slip's curves take the height alone. With every height write the
store carries it (`setHeightsForTracks`, the core's `jointGradeUpdates`): every end met takes the written
track's height, a through end its angle too, and its next point follows — its station stays; a track of two
points carries it on to its next joint. A point that is locked or depends on another is not moved.

**A gradient change at a joint.** On the joint itself it is marked (`kink` on the end points, set in
*Gradientenenden*, through joints only) and rounded with their `rv`; the marked joint carries the height
alone. HP.AR.01 judges it: above 1 ‰ (4.5 ‰ on a siding) rounded, up to there not; its curve leaves room for
the curves of the points either side. Beside the joint, the change is the next point of either track: the
panel says where — "Neigungswechsel 19,54 m hinter dem Übergang mit der Höhe von 201,23 m und einem
Ausrundungsradius von 5000 m" — and how far its curve reaches over the joint. That curve may reach into the
other track: the heights a track is built at are read on its gradient run on into the track beyond
(`joinedHeights`, two points each side), so both tracks follow the same parabola; the rules give a curve beside
a joint room up to the next change beyond it (`checkVertical`), and the two curves either side of an unmarked
joint must not run into each other.

What is left apart — a file brought in, a locked or dependent next point — is a finding: counted in the rules
list, told in full under *Gradientenenden*, where *Angleichen* brings the joined track into line. The profile
labels the angle against the horizontal at the start and end of the gradient.

## Routes

A route's profile (`routeProfile.js`) shows the points of all its tracks over the route's stations; a single
track is a route of one part, so the profile has one way of drawing and editing both. Every point stays its
track's (`owner`); where two parts meet, their end points are one joint point. A write goes to the owning
track and moves only within it; at a junction the station is fixed. The rule check runs per track and is
mapped onto the route; curves and their overlaps are drawn across track boundaries.

## Ground heights (`elevationSource.js`)

In the automatic choice the best source with a value answers each point:

1. registered point sources (extension point `terrainSources`): the Länder's **DGM1**
   read by the project server — the Länder publish it only as ZIP tiles without CORS headers, hence the
   server;
2. **DGM5** of the BKG as terrain-RGB tiles to zoom 15 (~3 m per pixel);
3. **MapTiler** terrain tiles worldwide (zoom 12, ~20 m per pixel).

The tile sources use the Mapbox encoding `h = −10000 + (R·65536 + G·256 + B)·0.1` m, "no data" as exactly
0 m. The choice is a user setting (per browser, not per project) and applies to cross sections and gradients.
Height systems (DHHN2016, DHHN92, EGM96) are treated as one — the difference is far below what these models
resolve against a gradient.

## Decisions

- **Gradients on request only**; stand-in heights are never stored.
- **Tabelle 12 read as above**, Regelwert button and length-governed radii as above.
- **A gradient's ends set by height and angle, every node a joint** (decision 0019): one height at every node,
  one gradient where a train runs straight on; a turnout has no height rules of its own, its branch a gradient
  of its own (replacing the lines through WA and ldS, the turnout's plane, the toe's one height and the design
  mode of decisions 270, 383–393).
- **Dependencies of one's own stay**, made in the point view.
- **The earlier lock of turnout heights is gone**; justification is a text on the height point.

## Tests

`gradientCheck.test.js`, `dependencies.test.js`, `joints.test.js`, `heightLocks.test.js`, `routeProfile.test.js`,
`elevationSource.test.js`, `elevationFill.test.js` next to the files; the store's side (carrying across a
joint, the angle set, the file's angle asked about, a turnout's toe) in `src/core/storage.test.js`; a turnout's
area, its plane and the height a track is built at in `src/core/test/core/switch/switchGradient.test.js`. The
ends and joints themselves are the core's (`crates/track/src/joints.rs`, its tests there).
