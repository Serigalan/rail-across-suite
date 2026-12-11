# noise — the noise study of a variant

`packages/core/src/noise/` · needs `native`

The levels the trains of a variant make at the buildings to be protected ([decision 0016](../../../docs/decisions/0016-noise-study.md)),
a model of the suite's own — simple and open to the eye, no proof after a standard. The computation is Rust
(decision 0005, `crates/noise`); `index.js` calls the core's module. The speeds come from the running time
simulation and are handed in — the Noise-Study-Tool runs both in a worker (`apps/noise-tool/src/model/`).

| Function | What it answers |
|---|---|
| `noiseDefaults()` | the assumptions proposed: `{ settings, groups }` |
| `noiseStudy(tracks, runs, receivers, barriers, settings)` | the emission of every stretch and the levels at the receivers: `{ step, emission: [{ trackId, from, to, day, night }], receivers: [{ id, use, day, night, limit, groups, heard, blocked } \| { id, use, error }] }` |

## The emission

A train sends out, as heard 25 m from the track, for one train an hour (the emission level L_m,E):

    L = 51 + 10 lg(5 − 0.04 p) + 10 lg(l / 100 m) + 20 lg(v / 100 km/h) + D_curve + D_cant   [dB(A)]

| Term | |
|---|---|
| 51 dB(A) | a train of 100 m at 100 km/h, all its vehicles disc-braked (`baseLevel`) |
| 10 lg(5 − 0.04 p) | p the share of disc-braked vehicles [%]: all 0 dB, none 7 dB — block brakes roughen the wheels (`discBrakes` per group: regional and long-distance 100 %, freight 10 %) |
| 10 lg(l / 100 m) | the train's length, the reference vehicle's |
| 20 lg(v / 100 km/h) | its speed where it is (`speedFactor` 20), not below 30 km/h (`leastSpeed`): a train standing or starting is not silent |
| D_curve | 8 dB in a curve tighter than R 300 m, 3 dB tighter than R 500 m (`tightRadius`, `tightCurve`, `wideRadius`, `wideCurve`): wheels squealing |
| D_cant | 2 dB per 100 mm of cant deficiency or excess the train runs with, I = 11.8 v² / R − u, at the most 6 dB (`cantPer100`, `cantMost`): the flanges pressed against a rail |

The terms of the brakes, the length and the curve are those Schall 03 had in its version of 1990; the speed's and
the cant's are this model's.

Every track is cut into stretches of 5 m (`step`). A run — one group of trains of a direction, its speeds the
simulation's — adds to each stretch it passes the level of one of its trains there (its speed when its middle
passes, the curvature and cant as it runs them), weighed by how many pass in an hour: by day (06:00–22:00) the day's
trains over 16 hours, by night the night's over 8. A stretch's emission level is the sum of all runs over it.

## The levels at the receivers

A stretch is a source of its length at its middle on the track axis, its sound spreading over the ground as over
half a sphere. From a line source of power L_W' = L_m,E + 10 lg 50 per metre — so that an endless straight track
is heard 25 m away with its emission level — a stretch of length Δl is heard at distance s with

    L_W' + 10 lg Δl − 10 lg(2π s²)

s reaching from the axis to the receiver 4 m above the top of rail (`receiverHeight`). Every receiver hears the sum
of the stretches within 3 km (`reach`), by day and by night, for all trains and for each group. Air and ground take
nothing, nothing is reflected.

A **noise barrier** of the civil layer lets nothing past: a stretch whose line to the receiver crosses it is not heard
at all, whatever the barrier's height. It stands along its track range at its offset (else 3.8 m, `barrierOffset`) on
its side (right where it names none).

A receiver is judged by the limits of its use, those of the 16th BImSchV for the area such a building mostly stands
in (`limits`): a detached house and an apartment building 59 dB(A) by day and 49 by night, commerce and offices 69 and
59. A receiver in a plane no track of the study lies in says so (`other_plane`).
