# 0016 — The noise study: the trains by direction, the receivers, a simple model of the suite's own

Status: **accepted** · the layer [`noise`](../../schemas/noise/1.0.schema.json), computed in
[`crates/noise`](../../crates/noise), the core's [`noise`](../../packages/core/docs/noise.md), the
[Noise-Study-Tool](../../apps/noise-tool/README.md)

## Decision

1. **A tool of the infrastructure editor, a layer of the project.** The Noise-Study-Tool (`apps/noise-tool/`, under
   `/noise/`) works on a variant's working copy as the other tools do, and writes a layer of its own, `noise` 1.0 —
   with the variants, checked in, checked at the door and on the server. It reads the tracks of the core and the
   noise barriers of the civil layer (0008) and writes neither.
2. **The trains by direction.** A direction runs from a place to a place — a station or halt by its point of the
   register, a buffer stop or a boundary by its end mark —, over the way the running time finds between them
   (0011). Its trains are counted by group — regional, long-distance, freight — by day (06:00–22:00) and by night
   (22:00–06:00). The way back is a direction of its own.
3. **The reference trains are OSRD's.** Each group runs with one of OSRD's example vehicles over the direction's way,
   through the running time simulation: regional trains with the EMU regional train, stopping 30 s at every station
   and halt on the way; long-distance trains with the intercity train (the high-speed train where the way is faster
   than it runs), stopping nowhere; freight trains with the freight train, stopping nowhere. At a boundary a train
   runs in and out at the line's speed. Without the simulation module the design speeds stand in, and no train stops.
4. **The emission from the speeds, the curve and the cant deficiency.** A train sends out, as heard 25 m away, for one
   train an hour: 51 dB(A) for 100 m at 100 km/h with disc brakes; 10 lg(5 − 0.04 p) for its share p of disc-braked
   vehicles (regional and long-distance 100 %, freight 10 %); 10 lg(l / 100 m) for its length; 20 lg(v / 100 km/h)
   for its speed there, not below 30 km/h; 8 dB in a curve tighter than R 300 m, 3 dB tighter than R 500 m; 2 dB per
   100 mm of the cant deficiency or excess it runs with there, at the most 6 dB. A tight radius and a cant that does
   not fit the speed only ever add. Every track is cut into stretches of 5 m; a stretch's emission is the sum of every
   run over it, by day over 16 hours, by night over 8.
5. **The receivers are points on buildings.** A receiver is a point set on the map on the building, in the plane of
   the tracks, with its use: a detached house, an apartment building, commerce or offices. The use sets the limits
   it is judged by, those of the 16th BImSchV for the area such a building mostly stands in: 59/49 dB(A) by day/night
   for a home, 69/59 for commerce and offices.
6. **The propagation: distance only, and the barriers let nothing past.** A stretch is a source on the track axis, its
   sound spreading over half a sphere, heard by a receiver 4 m above the top of rail up to 3 km away; an endless
   straight track is heard 25 m away with its emission level. Air and ground take nothing, nothing is reflected. A
   noise barrier lets nothing past, however high: a stretch whose line to the receiver crosses it is not heard at
   all.
7. **Rust computes.** The emission and the levels are `crates/noise`, an operation of the core's module (0005); the
   way and the trains' runs are the running time's, in the tool's worker, handed in.

## Why

- A first study has to tell where it gets loud and which barrier helps, before a standard's proof is worth its cost.
  The terms of the brakes, the length and the curve are those Schall 03 had in its version of 1990, which planners
  know; the speed's 20 lg v is that version's too. What is the suite's own — the cant deficiency's term — is small,
  stated, and only ever adds.
- Counting trains by direction, not by track, leaves the switches to the running time: the trains take the way a
  timetable's train would, and a station's tracks are run as they are.
- A barrier that lets nothing past is the bound of what a barrier can do: if a building is still too loud behind it,
  a barrier alone will not do; if it is quiet, its height is the next question.
- The receivers are the project's: a study is checked in with the variant it belongs to, and a variant with a barrier
  more is compared against one without.

## Open

- The settings kept with the project once they are no longer proposals; until then the core's defaults hold and the
  tool shows them.
- A barrier's height and the sound bent over its top (Maekawa), the ground's and the air's attenuation, reflections
  off buildings and barriers; a receiver's floor.
- Bridges and level crossings as surcharges; the track's superstructure (slab track, rail dampers).
- Levels as a map (a grid of receivers) and a variant against another.
- The layer in the format description rail-across-1.0 (`docs/format`): until it is there, a reader of the
  specification keeps it as a domain it does not know.
