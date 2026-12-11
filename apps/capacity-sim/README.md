# Kapazitäts-Sim

The capacity simulation of Rail-Across-Suite (roadmap, phase 4, K1; [decision 0013](../../docs/decisions/0013-capacity.md)):
a project's timetable run over a variant's net at a stage, as the Fahrplan-Editor runs it, and from the trains'
blocking times

- the **stretches** from one place where trains overtake, cross, begin or end to the next, each compressed after
  UIC Code 406 over a period: the occupancy time, the occupancy rate with its additional times and without, held
  against the recommended bound for its kind of line, and the trains that set it;
- the **minimum headways** of the trains that follow each other there, by kind;
- the **conflict areas** — what two or more trains of the period hold — and the **binding elements** of the
  critical chain — where each train's blocking time touches the one's before —, on a schematic plan of the variant
  ([decision 0013](../../docs/decisions/0013-capacity.md)), the schematic view the Signalling-Tool shows
  (`@rail-across/plan/schematic`) in a box of a fixed aspect ratio;
- how long each track and track section of a **station** is held, as a table and on a sketch of the station —
  the same schematic view, its tracks coloured by how much of the period they are held;
- the same for **another variant or stage** beside it.

What computes is the core's Rust module (`crates/capacity`, through `@rail-across/capacity`); the trains run with
the simulation module (`npm run sim` puts it in `public/sim/`). Served under `/capacity/`; the start page's
Kapazitäts-Sim lists the projects and opens a variant here: `?project=<id>&variant=<id>`.
