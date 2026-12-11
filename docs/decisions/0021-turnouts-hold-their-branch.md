# 0021 — A turnout's branch follows its main route, a gradient change in it on both; a crossover's area worked out anew

Status: **accepted** · computed in [`crates/switch`](../../crates/switch/src/gradient.rs) (`gradient.rs`,
`turnout_area.rs`), the core's [`switch`](../../packages/core/docs/switch.md), the Infrastruktur-Editor's [elevation
module](../../apps/layout-tool/docs/modules/elevation.md)

## Decision

1. **A turnout's branch follows its main route.** The main route keeps its own gradient; the branch takes it. The main
   route is the turnout's line route — the track the turnout was laid on: a 500 turnout laid on an R 500 keeps the arc
   as its line route, and the arc its gradient. A gradient change within the turnout is allowed: it is one on both
   routes, HP.AR.06 warns of it and HP.AR.07 asks its radius on either.
2. **Everything from WA to the ldS is the turnout's, and every height point there stands on both routes.** The
   branch's points there go; a point at WA and one on the ldS take the heights of the main route's sleeper plane,
   cant included — the two points on the ldS sleeper are coupled —, and every point of the main route between
   them stands on the branch too, where the main route's normal through it meets the branch: without cant the same
   height and the same vertical curve, with cant the same curve and the height lifted by the cant over the distance
   between the two tracks there (`u · y / 1500`). The store puts them in with every write that touches the
   turnout's tracks; on the branch they are the turnout's, shown only; a point locked or depending on another
   stays. Every point from WA to the ldS is marked as the turnout's in the profile and its table, on both routes.
3. **A branch leads nothing across its turnout.** Its end at the toe, written, takes no other track with it; the
   turnout puts it back to the main route's.
4. **Between the two ldS of a crossover** the connection runs straight and is as steep as the two main routes
   make it: said, the gradient there and the change at each ldS — not refused.
5. **Weichenbereich bearbeiten.** A crossover picked, a boundary on each of its four other
   tracks; beyond them nothing changes, at them height and angle stay. Between them the gradient points go and
   the heights are worked out anew:
   - **The turnouts' plane.** Each turnout's main route lies straight from WA to the ldS — the branch takes its
     heights from the sleepers, the cant included —, raised no more and lowered no more than set per turnout
     (each way on its own) against the
     heights as they are (the existing axis where one with heights lies along the track). Both turnouts lie in
     one plane, read at each ldS and some 11 m before it towards WA on both main routes (the distance set), kept
     near the gradient the line has from boundary to boundary: of the planes that keep the lifts, the one
     nearest those points.
   - **The connection.** At each ldS it runs on with its turnout's gradient — no change there. In one plane it
     runs straight through. Where the lifts do not allow one plane, the distance between the two ldS decides:
     less than 5 m — or overlapping, which is normal and couples all three tracks there — none is found; 5 m
     and more, a change halfway between them below 1 ‰, needing no curve (HP.AR.01); 20 m and more, a change
     with its curve at the connection's Regelwert, within the two ldS. Where none is found, the panel says
     with which lifts one would be.
   - **The approaches.** On each of the four tracks from the boundary to the turnout (WA; on the main route the
     ldS) new points join the gradient as it runs at the boundary to the plane: no more than set, each changing
     the gradient no more than set, its curve at the Regelwert where it lies (at least 20 m long, HP.AR.02;
     none below 1 ‰) and out of a stretch that asks for more, beside the next one's, clear of the boundary and
     out of the turnout (HP.AR.06); of those, the heights nearest the existing axis (or the gradient as it is).
   - **Each crossover by itself** (the default): a boundary on each of its four tracks, on a track
     it shares with another crossover no further than before that one's turnout (its WA on the track between
     two toes, its ldS on its main route); the turnouts beyond keep their heights. An approach too short for
     two new points meets its boundary in the planes as two planes across a shared track do (halfway, the
     change as small as its length asks); a longer one once it finds no room between plane and boundary —
     where the planes cannot then be found, the approach is what is said.
   - **Crossovers side by side** (where asked): crossovers sharing a track — two turnouts' main route, the
     short track between two toes — are worked out together, the planes of all their turnouts at once; a
     shared track takes no boundary, its approach runs from one turnout's plane to the other's, and the two
     planes meet across it as a crossover's two ldS do (halfway, the change as small as its length asks):
     from the first on a track shorter than 101 m, on a longer one once its approach finds no room.
   - **A gradient change in the turnout** (where allowed — the default): where no plane keeps the
     lifts, each turnout may take one change on its main route halfway between WA and the ldS (before the
     other's ldS where the two overlap), its curve at the Regelwert within them (HP.AR.06, a warning). From
     there to the ldS the turnout lies in its plane, towards WA as the change gives it, held to its lift with
     the curve; the connection takes the change on the same sleeper, the cant's share added, the approach
     before WA joins the gradient at WA. Straight is tried first.
   - **Base variants by the height at the ldS, their variants by the height at WA.**
     How a plane comes about: per turnout its height at WA, its gradient (and, where it bends, the change at
     its knee) are the unknowns; the conditions are the lifts — before, the lifts asked — and the connection
     meeting both turnouts at their ldS within its change; of the planes that keep them, the one nearest the
     heights as they are at the ldS and 11 m before it, its gradient near the line's, is taken. Without the
     lifts as a condition that alone lets WA lie far off (by 150 mm in a test), and the lifts asked as a
     condition left a tight limit without an answer — so the variants say where the turnouts lie, and the
     lifts asked judge them. 50 base variants, each its own height of each turnout at the ldS; of each 20
     variants, each its own height of each turnout at WA (where a change in the turnouts is allowed, every
     height twice, the second with a change from the first): 1000. The first of each is left to the search;
     the others above or below the heights as they are by none (a tenth of them) or from 1 mm to as much as is
     asked that way, on a log scale, drawn from a Halton sequence — evenly over every combination, the same
     each time; a height further off than asked could not keep the lifts. The planes hold the heights drawn as
     near as the conditions let them (weighed 100 000 against the rest). Every variant is judged by its
     planes, the cheap step: whether its turnouts keep the lifts asked, and how far it deviates at least (how
     far its turnouts lie from the heights as they are). Of those that keep them the 30 most promising, none
     alike another (their turnouts 5 mm apart somewhere at WA or the ldS), are worked out whole — the
     approaches the dear step —, and the three best offered, the best shown first, each with its deviation,
     new points, lifts, base variant and variant; the one picked is written. A track the search has to couple
     moves the planes: the first variant, left wholly to the search, is worked out whole first, and the tracks
     it couples are coupled in the planes of all. Where none keeps the lifts, what the variant that came
     nearest raised and lowered each turnout by is said. Shared out among a few workers.
   - **Fine adjustment: no kink in the connection.** The connection is written as its turnouts hold it — from each WA
     to the ldS in the plane of the main route's sleepers, the cant's share with it, the change in a turnout carried
     onto it at the knee —, which the planes read only near enough: where the two ldS meet in the middle, the planes
     may say "no change" while the connection as written changes by some tenths of a per mille there, without a curve
     (a change below 1 ‰ cannot have one of the least length). So every variant worked out whole is written as the
     project will write it (`turnout_gradient_updates`) and its connections looked at: where one changes its gradient
     at a point without a curve by more than 0.02 ‰, the planes are worked out again with that connection's change set
     off by what was found, until it runs on straight (at most four times); a connection that would change between its
     ldS by less than 1 ‰ is then held straight from ldS to ldS. Either is taken only where the turnouts still keep
     the lifts asked. The connection's gradient at the ldS is read from the knee where the turnout changes its
     gradient, and a change in a turnout below 1 ‰ — a kink, too — is not made: the turnout is worked out without one.
     A variant left with a kink ranks after every one without, and says where.
   Written as one step. To begin with the boundaries stand 100 m from WA, a turnout may be raised or lowered
   by 50 mm and a point may change the gradient by 20 ‰.
6. **The Höhenprofil panel** has two pages beside its track list: *Höhendaten laden* and *Weichenbereich
   bearbeiten*.

## Why

- A turnout is laid into a line that has its gradient; the turnout's sleepers carry both routes, so the branch
  has to follow the plane they span. Letting a branch's own gradient move the main route (0019) made the
  turnout change the line it was laid into.
- Two main routes at different heights give a crossover's connection whatever gradient is left between the two
  ldS; whether that is acceptable, and how far the main routes may give way, is the planner's to weigh — the
  tool searches within the limits they set.

- The procedure is the planner's: the gradient points in the area go, the turnouts are brought
  into one plane within what each may be raised or lowered, the plane averaged from the ldS and the points
  some 11 m before them, and the approaches laid to it with little deviation. A turnout is moved as a whole;
  how far it may move is what the planner weighs.

## What it costs

- The branch's points between WA and the ldS are no longer the planner's: a point set there by hand is taken
  away with the next write on the turnout's tracks; a gradient change in the turnout is set on the main route.
- A project opened keeps its heights until a write touches a turnout's tracks; then the branch is put in the
  plane.
- The points between boundary and turnout go, and with them every change the gradient as it is had there: an
  approach is a new polygon, its deviation as small as it can be, not limited. A gradient from a terrain model
  (−31 ‰ beside 2 ‰, say) leaves approaches that cannot reach the plane within
  20 ‰ and the Regelwert on 100 m; the panel names the track — the boundary is to be put where the gradient
  as it is runs as the line does.
- The approaches are solved on a grid of knots, coarser where that finds nothing, then two knots wherever they
  fit best, the knots moved metre by metre as long as the heights come nearer: a solution a free placement
  would find may be missed.
- An average of four points is no design: where the two main routes lie apart in height and the ldS some way
  apart along them, the plane takes a gradient that bridges the difference (5 cm over 32 m: 1.1 ‰), the
  turnouts tilted about their ldS rather than lifted as a whole; held near the line's gradient, not to it.
- Crossovers side by side are one area: crossovers sharing tracks are worked out together, and the lift that
  brings all their turnouts into their planes can be large where the gradient comes from a terrain model. A
  shared track coupled is joined by one change halfway: a solution an S between the two
  planes would give is left out there.
- A change in the turnout is the planner's way out: allowed, it can bring a group of crossovers into their planes
  with far less lift. Its place is fixed halfway, where its curve has the most room; one change per turnout. The
  rule of no change at an ldS stands.
- In a canted curve the two sleeper planes of a crossover are parallel: they meet only where the outer track
  lies higher by `u·a / 1500` (100 mm cant, 4.5 m apart: 0.30 m). One plane asks the lifts for that.
- Worked out together, the crossovers take the lift the most demanding one asks — two ldS overlapping with cant on
  both main routes give the connection there heights apart that only lifts bring together; each crossover by
  itself needs only its own. The check of the gradient along each track does not see the other track of a
  crossover's connection.
- With cant the branch is held at its points only: between them it runs straight, off the sleeper plane by
  what the distance between the tracks grows over the stretch times the cant / 1500. Worked out anew, the main
  route has no point between WA and the ldS, so the branch none either: with 45 mm cant on a 500 – 1:12
  (2.25 m apart at the ldS) about 1.7 cm halfway.

## Open

- A turnout whose ldS lies beyond the end of its main route's track (the next track carrying on): *Weichenbereich
  bearbeiten* says so and does not work it out.
- A crossover whose two turnouts share a track; three turnouts on one track.
- A boundary beyond the track before WA or the main route, on the track that carries the line on.
- The branch's heights at every sleeper with cant (*Zwangsgradiente*), not only at WA and the ldS.
- The branch put in the plane when a project opens, not only with the next write on the turnout's tracks.
- *Übernehmen* tried on a crossover with designed gradients; the test project's gradients came from the terrain
  model and fitted no limits.
