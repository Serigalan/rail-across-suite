# 0015 — The physical figures: the alignment judged by what a vehicle meets on it

Status: **accepted** · computed in [`crates/ride`](../../crates/ride), the core's
[`ride`](../../packages/core/docs/ride.md), the Layout-Tool's [`ride`](../../apps/layout-tool/docs/modules/ride.md)

## Decision

1. **Beside the rulebook check, a check by physical figures.** The Layout-Tool's Prüfen has a point
   „Physikalische Kennwerte“: the layout is read for what a vehicle meets on it — lateral acceleration, jerk, roll,
   lateral force, track twist — rather than for its elements' lengths, radii and ramp gradients. The form of a
   transition (clothoid, Bloss, none) is then an outcome, not a rule: any alignment is fine that holds the limits.
2. **Every way, in both directions.** A way starts at a free track end and follows the switches along their routes;
   every further way differs from the others at one switch at least. A way ends at a free end, or 500 m into one
   track that a way found before runs along in the same direction (the 500 m kept, so that where it joins is read in
   full). Each direction is a way of its own: once the speeds are a train's, the figures differ by direction. The
   search stops at a set number of ways (5000) and says so.
3. **The speeds are a train's.** For every way the running time simulation (0011) runs three trains from the design
   speeds, without stopping: a passenger train (OSRD's intercity train; its high-speed train where the way is faster
   than 200 km/h), the fastest freight train (OSRD's freight train, at most 100 km/h) and the slowest (half the design
   speed, at least 40 km/h). A vehicle in a train meets at a station every speed the train has while passing there;
   the figures take the highest, the cant excess the lowest — on the safe side wherever in the train it runs. Without
   the simulation module the design speeds stand in.
4. **Two reference vehicles.**
   - *The reference coach* bears the figures of the line speed: its bogies' pivots 18 m apart, centre of gravity 1.7 m
     above the rail; lateral acceleration at the rail 0.85 m/s², its **step** where it changes faster than the body
     follows (0.4 s) 0.57 m/s², the **jerk in the body over the pivots** as a passenger feels it 3.0 m/s³, the
     **body's roll acceleration** at its centre of gravity from the track's roll 0.12 m/s², roll rate 2.5 °/s, roll
     angle 6.13° (160 mm of cant: 6.123°). As Kall takes a coach apart — each bogie led by the track elastically,
     swinging into a step at its own frequency, a body of 30 t swaying, yawing and rolling on its bogies' air springs
     — the lateral force per axle at the bogie putting in more (11 kN: the quasi-static force at 0.85 m/s² with 30 %
     for the swing) and the springs' travel (60 mm: free play and soft bump stop, to the hard stop).
   - *Two sets of limits:* where the coach meets a switch the step and the jerk are held to 0.70 m/s² and 3.8 m/s³,
     as a rulebook allows more there too — the turnouts' usual speeds step by about 0.65 m/s², and Vogel (1936, in
     Kall 1939) found a turnout of R 500 well bearable at 65 km/h and very unpleasant at 70; along the line 0.57 and
     3.0 hold.
   - *The reference wagon* bears what slow, heavy and torsionally stiff vehicles need: four axles on Y25 bogies
     (wheelbase 1.8 m, pivots 14 m), no secondary suspension; the twist of a cant ramp 2.5 mm/m over both bases, the
     lateral acceleration of the slowest freight train towards the inside of a curve (cant excess) 0.7 m/s² and of the
     fastest towards the outside 0.85 m/s², the lateral force per axle loaded (90 t, centre of gravity 2.0 m; 25 kN,
     found as the coach's), its roll on the primary springs with the friction dampers stood in for by a damping ratio.
5. **Every value is a proposal.** The limits, the vehicles, the trains and the search are set on the page, kept in
   the browser per project (not in the document), exported to a file and read from one.
6. **Where it is computed.** The search, the line of a way, the figures and both suspensions are Rust
   (`crates/ride`, behind `@rail-across/core/ride`, 0005); the Layout-Tool runs them with the simulation module in a
   worker. The findings are listed by place — the same stretch on several ways once, with its directions —, each way
   with its worst figure; a click shows it on the map and opens its diagrams, all figures under each other over the
   way, given out as SVG.
7. **The highest speed by the figures.** Every way is read at one speed after the other, 300 km/h down in steps
   of 5 km/h; each metre keeps the fastest at which every figure holds, each track the lowest of all ways and
   directions. Beneath these points lies a curve that never passes one and changes by 1.0 m/s² at most, as a
   train accelerates and brakes; the rule catalogue's speed stands beside it element by element, as the
   rulebook gives it. Both are shown side by side, the
   stretches where the figures let trains run faster or slower than the rulebook marked. A turnout's speed stays
   on the turnout: what a diverging train meets counts on its elements, and behind it the train is read held to
   the turnout's speed, as the speed signalled for a diverging route holds it.

## Why

- A rulebook's lengths and ramp gradients stand for physics they do not say; the figures say it, the same for every
  form of alignment, also for a curvature step, an intermediate arc or a very short element.
- A train's speed is not the design speed: it brakes before a restriction and accelerates after it once its end is
  past. Read with steps of the design speed, every change of it would be a jerk.
- What changes quickly is read in the body, not over a length of track. A step of curvature or a kink of a ramp
  reaches a passenger as fast as the bogies' guidance and the suspension let it, whatever the speed (Kall 1939,
  coaches on swing bolsters in reverse curves): the jerk grows with the step, not with the speed. Read over 18 m at
  the rail it would grow with the speed, and a curve without transition would need a radius growing with v³ — at
  200 km/h 15 900 m against a rulebook's 10 000; the roll acceleration read so grew with the speed too. Two steps
  within the time the body needs count both, as counter curves close together do.
- The jerk is read over the pivots, where Kall reads it: there each bogie's step arrives almost whole, at the body's
  centre as two halves. It grows with the step alone, about 5.3 m/s³ per m/s² above 100 km/h. The step (0.57 m/s², a
  rulebook's 86 mm of cant deficiency) and the jerk (3.0 m/s³) hold the rulebook's radii without transition at every
  speed; above 100 km/h the rulebook asks more, for its radii follow the jerk over the coach's length — the reading
  Kall calls „grundsätzlich falsch“. That the model lets larger steps through there is its finding, not a fault to
  calibrate away; vehicles measured would settle the limit.
- The coach's length enters only where it is one: the body is led at two pivots, so a step reaches it twice, 18 m / v
  apart (Kall: the faster, the further the body rolls). A bogie rolls with its wheelsets, a ramp's kink turning it
  over its wheelbase. The body's roll acceleration is read as the track's roll drives it — what the lateral
  acceleration rolls it is the jerk's —: a rulebook's regular ramp, 1 : 10 v, holds 0.12 m/s² up to 230 km/h, 1 : 8 v
  up to 200 km/h.
- The wagon brings in what the coach does not: twist over its stiff frame, which does not depend on speed, and the
  inward lateral acceleration of a slow heavy train in a canted curve.

- The highest speed asks the model what a rulebook's speed tables answer by its radii and gradients: where the two
  part, the figure that governs says why — on the test net with its link line the roll acceleration at the joint
  of a compound curve's transitions keeps the model below the rulebook's 160 km/h, the jerk at curves without
  transition lets it run faster.

## Open

- Directional design speeds: the document states one per element; a second column, or the speeds the signals
  signal, would give each direction its own.
- The wagon's friction dampers modelled as friction (sticking and slipping), its empty state's dynamics, a bump stop
  in the coach's model; limits for the wheel load shift.
- Keeping the settings with the project in the document, once they are no longer proposals.
- The bogie's own yaw and its leading wheelset's guiding force (Heumann's diagram): the guidance is one lateral
  spring and damper per bogie, its values Kall's estimate; what the leading wheel takes at a kink is more than the
  bogie's force shared by its axles. Measured guidance values would settle the jerk limit, which they move between
  2.6 and 3.2 m/s³.
- Friction instead of viscous damping, in the coach as in the wagon (Kall's swing bolster: the amplitude falling by
  the same amount each half swing).
