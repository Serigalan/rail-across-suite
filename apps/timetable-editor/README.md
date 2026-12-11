# Fahrplan-Editor

The timetables of a project, laid on the net of one of its variants
([decision 0012](../../docs/decisions/0012-operations-timetables-and-vehicles.md)). The start page lists the projects under
*Fahrplan-Sim* and opens a variant here, `timetable/?project=<id>&variant=<id>` (`&action=view` its head alone,
`&timetable=<id>&train=<id>` the timetable and train shown). The net is this browser's working copy of the variant
where there is one, else its head, and only read; the timetables are the project's, on the server.

## What it does

Its rail has four sections: **Fahrplan**, **Züge**, **Fahrtübersicht** and **Fahrzeit rechnen** (`&section=trains`,
`live` or `runtime` opens one; without it Fahrplan).

- **Fahrplan**: in the panel the project's timetables as a list — a new one, another name, deleting it —, the
  **infrastructure** it is laid on — a variant of the project, chosen there and loaded in place (a timetable belongs
  to none: it names the net by id) — and its settings: the block occupancy (below) and the axis and window of the
  table and the graphical timetable. In the middle the timetable chosen in three windows, one under the other: the
  **tabular timetable** — the stations along the way of the axis train down the side, a column per train with its
  times, a table for each direction —, the **Bildfahrplan** (below) and a plain **map** of the infrastructure, the
  axis train's way marked. A click on a train in the table or the graph opens it in Züge.
- **Züge**: the timetable chosen in a list, *Neuer Zug* under it, and its trains grouped by where they begin and
  end, each group by departure; on the page the train chosen (below).
- **Timetables**: a project has any number, by name; whoever sees the project changes them, a template's the
  admins alone. A change lives in the page until *Committen* keeps it in this browser — where the Baubetriebs-Sim
  and the Kapazitäts-Sim read it too —, and *Einchecken* sends every committed timetable of the project to the
  server ([decision 0017](../../docs/decisions/0017-commit-before-keeping.md), `@rail-across/timetables/kept`);
  one saved by someone else meanwhile stays committed, on theirs, and says so. Making a timetable and deleting one
  are the server's at once, as a variant's are on the start page.
- **A train**: its number, kind and name, its vehicle from the catalogue (the Fahrzeug-Editor's, *Ansehen* in a tab
  of its own) in a traction mode and comfort, its departure, its margin and how it is spread.
- **Its way**: it **begins and ends at a station** — the layout's station tracks of one name, or a station of the
  Signalling-Tool on the tracks of its stopping places and platforms — on a track chosen or the nearest, or at a
  buffer stop or a boundary of the planning area the Layout-Tool set, running in or out over a boundary at its
  speed; on the way it stops or passes at stations and halts (a name only platforms carry), with its dwell and a
  departure it waits for. The choice of its first and last point offers stations, buffer stops and boundaries
  only. From each point to the next it may prefer an itinerary of the Signalling-Tool, between stopping places of the two stations; where the
  run cannot take it, it runs the shortest way and says so.
- **Its times**: run with OSRD's simulation core (`@rail-across/running-times`) whenever what it is run with changes
  — a row for every station along its way, the stations it passes among them (*Hier halten* makes it stop there),
  its running time, length, speed and energy, its way on the map.
- **Fahrtübersicht**: the timetable played on the map, every train in its colour, the track sections it occupies or
  its routes hold.
- **Blockbelegung**: a train runs only into a free block — from main signal to main signal of the variant's
  signalling, the overlap beyond with it; without main signals the whole way is one block. Where the variant has
  track sections (the Signalling-Tool's Freimeldeabschnitte), a block is held section by section, and each section is
  free again as soon as the train has left it: a route over a section another train holds waits for that section
  alone, and a conflict names it. The timetable says what
  happens where two trains need one block: *Konflikte nur anzeigen*, each train run for itself; or *Züge warten
  automatisch*, the trains given the net by departure or by kind in an order set (*Vorrang*), each waiting —
  later from its start, longer at a stop, else before the signal — until the block is free. A train's page says
  where it waits and for whom, or where it conflicts and when; the list marks both. The times a block is held
  beyond the running (route setting, distant signal, release) are set there too.
- **Takt**: copies of a train at an interval, their numbers counted on, committed with the dialog's Committen —
  offered, as Kopieren and Löschen, once the train is committed. In the list a Takt is one row of its own
  (`taktGroups`: trains alike but for number and time, each the same time after the last) — its numbers as one,
  `RB 7573xx`, when its trains leave and arrive in the hour, `xx:58 → xx:28`, and its interval —, its trains
  folded under it. Chosen, it opens on a page of its own: what is set there is set for all its trains, the others
  following the first at the Takt (`remadeTakt`); *Takt* sets the interval, the number of trains and how their
  numbers count on anew, *Kopieren* copies the whole Takt, *Taktzug löschen* deletes it after asking.
- **Konflikte auflösen**: the train — on a Takt's page the whole Takt — moved later by what it is late by waiting
  (or, where conflicts are only said, by the longest time it holds a block with another), on to the whole minute,
  and run again, until it runs without conflicts or waits; a change of the draft, committed as any other.
- **Speed and height**: under a train's page, its speed over its way — allowed, fastest, with its margin — and
  under it the height of the tracks along it, the stations it passes marked.
- **Fahrzeit rechnen** (`src/runtime/`, what the Simulation-Tool was): in the same rail, its result under it in the
  same panel, a single train computed on
  its own — a vehicle, a start, stops and an end among signals, platforms and points picked on the map, a margin —
  over the shortest way and up to two alternative routes, the shortest and the fastest of them marked, each shown on
  the map at a click; of the route shown its result (running times, the times at its stops, energy, the run played on
  the map), the speed and the height over its way under the map. It keeps its state while the timetables are shown; `&section=runtime` opens it, and the
  Simulation-Tool's old address (`simulation/`) leads on to it. Instead of the variant's net it runs over one of
  **OSRD's nets** the server holds (RailJSON files laid into its directory by hand, `RA_SERVER_OSRD`), where there
  is one: chosen under *Netz*, it is shown on the map, its operational points are the places to start, stop and
  end at besides points on the map, and its slopes, curves, speed sections and electrification are what the train
  runs with.
- **Bildfahrplan**: every train along the way of one, the stations across at their distances, the time downwards;
  under each, the blocks it holds over time (Sperrzeitentreppe), red where two trains hold one at once.

## Development

```sh
npm run sim && npm run dev   # with a project server on 127.0.0.1:8787 (OLT_API_TARGET)
npm test
npm run lint
```
