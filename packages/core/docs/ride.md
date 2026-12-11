# ride — the physical figures of a layout

`packages/core/src/ride/` · needs `native`

The alignment judged by what a vehicle meets on it ([decision 0015](../../../docs/decisions/0015-physical-figures.md)):
every way a train can run over the net, and along each the figures of a reference coach and a reference wagon
against limits that the user may set. The computation is Rust (decision 0005, `crates/ride`); `index.js` calls the
core's module. The speeds come from the running time simulation and are handed in — the Layout-Tool runs both in a
worker (`apps/layout-tool/src/core/utils/ride/`).

| Function | What it answers |
|---|---|
| `rideDefaults()` | the proposals: `{ settings: { coach, wagon, limits, railDistance, step, cover, maxRoutes, topSpeed, curveAcceleration }, criteria }` |
| `findRideRoutes(tracks, switches, settings)` | every way over the net: `{ routes: [{ pieces, junctions, end }], truncated }` |
| `evaluateRide(tracks, route, profiles, settings, { series })` | the figures along a way: `{ length, offsets, summary, limits, findings, unchecked, switchZones, trains, series? }` |
| `maxSpeedRide(tracks, route, settings)` | the highest speed along a way by its figures: `{ grid, length, offsets, vmax, governing, unchecked, held, top, step }` |

## The ways

A way starts at a free track end and runs into the net over switches along their routes, links and joints
(`tracks_on_from`). Where it may go on more than one way, each is followed, so every way differs from the others at
one switch at least. A way ends at a free end (`free`), where it could only run onto a track it has run along
(`loop`), or 500 m (`cover`) into one track that a way found before runs along in the same direction (`covered`):
the 500 m are kept, so that what happens where it joins is read in full; a shorter track already run along is run
along whole. Each direction is a way of its own, found from the other end — the figures are not the same both ways
once the speeds are. A ring, which no free end leads into, is started from its first track not run along yet. The
search stops at `maxRoutes` (5000) and says so (`truncated`).

## The line of a way

`crates/ride/src/line.rs` lays a way out as one run of elements in the direction it is run: curvature [1/m] and cant
[mm] signed as the bands sign them (right curves positive), turned over where a track is run against its stationing;
a clothoid changes both straight, a Bloss transition along 3t² − 2t³, its cant ramp too. An element cut by the way's
end keeps its form.

## The speeds

For three trains the simulation gives the speed of the head along the way: a passenger train for the coach, the
fastest freight train (design speed, at most the wagon's top speed, 100 km/h) and the slowest (half the design speed,
at least 40 km/h, at most the design speed). A vehicle somewhere in a train meets at a station every speed the train
has while passing there — its head from there to a train's length beyond; the figures are read with the highest of
them, the cant excess of the slow train with the lowest. Without a run the design speed stands in.

## The figures

The coach — its bogies' pivots 18 m apart, each bogie's wheelsets 2.5 m, each bogie led by the track elastically
(1000 kN/m, 60 kNs/m), centre of gravity 1.7 m above the rail, running circles 1.5 m apart, its body on air springs,
swaying, yawing (radius of gyration 7.6 m) and rolling:

| Criterion | | Proposed limit |
|---|---|---|
| `lateral` | a_q = v² κ cos φ − g sin φ at the rail | 0.85 m/s² |
| `step` | Σ\|Δa_q\| within the time the body needs to follow (0.4 s, over v · 0.4 s): a curvature step, or a transition too short to be one | 0.57 m/s² |
| `jerk` | in the body over the pivots as a passenger feels it, from the guidance and the suspension | 3.0 m/s³ |
| `rollRate` | φ̇ = v · φ′ | 2.5 °/s |
| `rollAcceleration` | the body's, 1.7 m · ψ̈, from the track's roll, as its suspension passes it on | 0.12 m/s² |
| `rollAngle` | φ = asin(u / s) | 6.13° (160 mm, the rulebook's largest cant, give 6.123°) |
| `force` | lateral force per axle at the bogie putting in more, from its guidance | 11 kN |
| `travel` | the air springs' lateral travel | 60 mm (free play and soft bump stop, to the hard stop) |

What changes quickly is read in the body, not over a length of track. A step of curvature or a kink of a cant ramp
reaches a passenger as fast as the bogies' guidance and the springs and dampers let it, whatever the speed, as Kall showed for coaches on
swing bolsters (Organ für die Fortschritte des Eisenbahnwesens 1939, 243–256): the jerk grows with the step, not with
the speed, and to divide the step by the time between the two bogies is, in his words, „grundsätzlich falsch“. Read
at the rail over the coach's length, v · Σ|Δa_q| / 18 m, a curve without transition would need a radius growing with
v³ — at 200 km/h 15 900 m where a rulebook asks 10 000 —; the roll acceleration read so, 1.7 m · v² · Σ|Δφ′| / 18 m,
grew with the speed as well. The coach's length enters only where it is one: the body is led at its two pivots, so a
step reaches it at the front and 18 m / v later at the rear (Kall: the faster, the sooner the rear bogie follows, the
further the body rolls). Each bogie rolls with the mean of its wheelsets, so a kink of a linear ramp turns it over
its wheelbase; the body follows through its springs.

Kall's coach, taken apart as he takes it (`dynamics.rs`): a step of the lateral acceleration reaches a bogie whole,
but the track, the wheelsets and the bogie frame give way under the guiding force, so the bogie swings into it at its
own frequency (about 2 Hz), its swing dying out within the first one; the body hangs on the two bogies' air springs.
Its radius of gyration in yaw is near half the pivot distance, so over each pivot it takes its own bogie's step almost
whole, as if the other pivot were not there. The jerk is read there, over the pivot where it is larger, as Kall
reads it.

Over the pivots the jerk grows with the step alone: for a step of 0.5 m/s² it is 2.61 m/s³ at 100 km/h, 2.71 at 160,
2.59 at 200; into R 500 at 70 km/h it is as much larger than at 65 as v²/R, as Kall found with Vogel. The step limit,
a rulebook's 86 mm of cant deficiency (0.57 m/s²), holds its radii without transition up to 100 km/h; the jerk limit,
3.0 m/s³, holds them everywhere (2.94 at most, at 100 km/h). Above 100 km/h the rulebook asks more: its radii follow
the jerk read over the coach's length, v · Δa / 18 m, which Kall calls fundamentally wrong — at 160 and 200 km/h even
its radii at its discretion keep the jerk over the pivots below its regular radius at 100 km/h. The jerk limit depends
on the guidance assumed: between 500 and 2000 kN/m and 30 and 120 kNs/m the rulebook's regular radii ask 2.6 to
3.2 m/s³. A clothoid of 40 m without cant into R 2333 at 160 km/h holds the jerk (2.1 m/s³) but swings the body
50 mm across its springs and the bogie past its lateral force.

**Two sets of limits.** Where the coach meets a switch — from when its front bogie and the window of the step reach
an element that names one, to a second after its rear bogie has left it — the step and the jerk are held to limits
of their own, `switchStep` 0.70 m/s² and `switchJerk` 3.8 m/s³, as a rulebook allows more there too: the turnouts'
usual speeds (R 190 at 40, 300 at 50, 760 at 80, 1200 at 100 km/h) step by about 0.65 m/s², some 100 mm of cant
deficiency, past the line's 0.57. The values follow Vogel's ride (1936, in Kall 1939): into a turnout of R 500 well
bearable at 65 km/h (0.65 m/s², 3.5 m/s³ over the pivots in the model) and very unpleasant at 70 (0.76, 4.1). A way's
answer names these stretches (`switchZones`); a finding and the summary give the limit that held where the figure
passes it most, and the worst place of a figure is the one that takes the largest share of its limit.

The roll acceleration is the body's as the track's roll alone drives it: the suspension is linear, and what the
lateral acceleration rolls the body is the jerk's to read (else every curve without transition would pass 0.12 m/s²
on the body's roll alone). A linear ramp of a rulebook's regular gradient, 1 : 10 v, holds 0.12 m/s² up to
230 km/h, 1 : 8 v up to 200 km/h, 1 : 6 v up to 160 km/h.

The wagon — four axles on Y25 bogies (wheelbase 1.8 m, pivots 14 m), empty 22 t with its centre of gravity at 1.0 m,
loaded 90 t at 2.0 m, rolling on its primary springs:

| Criterion | | Proposed limit |
|---|---|---|
| `twist` | the cant's change over the wheelbase and over the pivots | 2.5 mm/m |
| `excess` | a_q of the slowest freight train towards the inside of a curve | 0.7 m/s² |
| `freightLateral` | a_q of the fastest freight train towards the outside | 0.85 m/s² |
| `freightForce` | lateral force per axle, loaded, slow and fast | 25 kN |

The lateral force per axle is the coach's at the bogie putting in more — what its guidance takes, shared by its two
axles —, the wagon's its whole force shared by its four. Its limits are the
quasi-static force at the limit of the lateral acceleration and 30 % more for the suspension swinging: 40 t / 4 axles
· 0.85 m/s² · 1.3 ≈ 11 kN for the coach, 22.5 t · 0.85 m/s² · 1.3 ≈ 25 kN for the loaded wagon. The force passes
its limit where the lateral acceleration is too high or where the suspension swings too far after a jerk. (The
leading axle's guiding force, which a track-shifting limit such as Prud'homme's bounds, is more than an even share;
it is not what is read here.)

The suspensions (`dynamics.rs`): the coach's bogies each swing on their guidance, its body sways, yaws and rolls on
their air springs, coupled, driven by the lateral acceleration and the track's roll at either bogie; the wagon rolls about a pole above its axle boxes, its friction
dampers stood in for by a damping ratio. Both are integrated in time along the way (RK4, steps of 20 ms at most, shorter where the bogie's guidance asks it).

A finding is a stretch where a criterion passes its limit, with its peak, each end and the peak placed on a track
and station. Where an element states no design speed, nothing that needs a speed is read (`unchecked`); the twist
and the roll angle are read everywhere.

Every number of the vehicles and every limit is a proposal: `rideDefaults()` gives them, and what a page sends in
`settings` overrides them one by one.

## The highest speed

`maxSpeedRide` (`vmax.rs`) reads a way at one speed after the other, from `topSpeed` (300 km/h) down in steps of
5 km/h, each time all of it at that one speed — the passenger train at it, the fast freight train at it as far as
the wagon may run, the slow one at its share — and keeps at every metre the fastest step at which no figure passes
its limit there (`vmax`, null where none holds) and the criterion that stops the next step up (`governing`). It
searches coarse first, four steps at a time, then the steps between; where no coarse step lets a station pass and a
figure that changes with the speed failed there, it reads every step: in a curve with much cant the slow train's
excess of cant fails below and the roll acceleration or the lateral acceleration above, and the window between may
be narrower than the coarse step. Where only the twist or the roll angle fail, no speed helps.

Two things keep a turnout's speed on the turnout. A finding within a switch zone counts only on the turnout's own
elements: the coach whose leading pivot runs into the branch while its middle is still on the track before stands
for the speed of the turnout, and a train that diverges is held to it from the tip on. And behind a turnout the way
runs through slower than `topSpeed` the coach swings on from the branch it ran through too fast; the stations up to
1000 m behind it are read once more with the train held to the turnout's own speed in it, until its rear pivot is
off it, and keep the higher of the two. The stretch where it is still held says nothing of the track (`held`).

