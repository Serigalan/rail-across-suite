# Rail-Across-Suite

*Railway planning across disciplines* — a modular open-source toolkit for railway infrastructure planning, built
around a shared data core. Short form: Rail-Across. Projects are exchanged as `.railacross` files.

![Rail-Across-Suite architecture](architecture.svg)

## How it fits together

- **Infra-Data** is the core: one data model for the infrastructure — tracks, switches, platforms, signals,
  catenary — and for operations — vehicles, timetables ([data model](docs/data-model.md),
  [decision 0008](docs/decisions/0008-core-and-layers.md)). It is checked against the JSON schemas in `schemas/`,
  versioned on the project server and written to the file format `rail-across-1.0`
  ([decision 0006](docs/decisions/0006-the-format-rail-across-1.0.md)).
- **The modules** work on Infra-Data directly — one project, one sign-in, no export from one tool into the next.
- **The Simulation-Core** computes running times and blocking times on that data, on the simulation core of
  [OSRD](https://osrd.fr) ([decision 0011](docs/decisions/0011-running-times.md)). The simulations work on the
  data through it. It is Rust, built to WebAssembly, and runs in the browser
  ([decision 0005](docs/decisions/0005-rust-computes-javascript-shows.md)).

| Module | Works on | What it is for |
|---|---|---|
| Layout-Tool | Infra-Data | the alignment: tracks, switches, gradients and heights, point clouds, the 3D view |
| Civil-Tool | Infra-Data | platforms and passenger stops, surveys and reference axes, the title block |
| Signalling-Tool | Infra-Data | signals, train detection, routes ([decision 0009](docs/decisions/0009-signalling.md)) |
| Catenary-Tool | Infra-Data | the electrification: the ranges under contact wire and their system |
| Noise-Study-Tool | Infra-Data | the trains' emission, propagation, noise barriers, the levels at the receivers ([decision 0016](docs/decisions/0016-noise-study.md)) |
| Rolling-Stock-Editor | Infra-Data | vehicles in OSRD's format, with OSRD's examples ([decision 0012](docs/decisions/0012-operations-timetables-and-vehicles.md)) |
| Timetable-Sim | Simulation-Core | a project's timetables, trains from station to station, and their running times |
| Capacity-Sim | Simulation-Core | headways and occupancy after UIC 406 ([decision 0013](docs/decisions/0013-capacity.md)) |
| Construction-Sim | Simulation-Core | the net construction stage by construction stage ([decision 0014](docs/decisions/0014-construction-scenarios.md)) |

Every module has a plan export of its own ([decision 0031](docs/decisions/0031-plan-export-in-every-tool.md)).

## Three ways to run it

- **On a server**, for a team: the suite's start page, every module and the project server with users, rights,
  variants and history behind one address. How to set up and run an instance: [deploy/README.md](deploy/README.md).
- **The local version**, in the browser alone: the project server runs in the browser as WebAssembly, the data
  stays on the device — no account, no installation ([decision 0028](docs/decisions/0028-front-page-and-local-version.md)).
- **The desktop app**: the whole suite in one window, the project server in the same process, the projects in a
  folder of one's choice ([crates/desktop/README.md](crates/desktop/README.md)).

The local version and the desktop app bring an example project as a template, to try the suite on.

## Repository

One repository holds the core, every module and the server
([decision 0001](docs/decisions/0001-one-repository-one-licence.md)):

| Directory | Content |
|---|---|
| `apps/` | one app per module, and the suite's start page with the local version ([apps/README.md](apps/README.md)) |
| `packages/` | what the apps and the server share: the core's JavaScript face (`core`), point clouds, plans, timetables, running times, vehicles, capacity, basemaps, 3D models and the suite's look (`ui`) |
| `crates/` | the core's Rust crates and the project server (`crates/server`), the server for the local version (`crates/server-wasm`) and the desktop app (`crates/desktop`) |
| `sim/`, `crossover/`, `optimizer/` | Rust, built to WebAssembly: the Simulation-Core on OSRD's, the search of the extended switch connection, the track optimizer |
| `schemas/` | JSON Schema per domain, shared test vectors for the core's JavaScript and Rust alike |
| `server/` | the project server's database schema and its HTTP tests ([server/README.md](server/README.md)) |
| `deploy/` | running an instance: configuration, setup, deploy, release, monitoring |
| `docs/` | data model, decisions, file format, glossary, conventions |
| `tools/` | repository checks |

## Development

Node 22 or later and a Rust toolchain (with the target `wasm32-unknown-unknown`).

```bash
npm install                                   # every app, package and the server's tests (one npm workspace)
(cd packages/core && npm run wasm)            # the core's WebAssembly module
cargo build --release -p rail-across-server   # the project server
target/release/rail-across-server create-admin <login>
RA_SERVER_INSECURE_COOKIE=1 target/release/rail-across-server serve
(cd apps/home && npm run dev)                 # an app, its /api led to the server
npm run check                                 # the repository's rules
```

Data kept out of the history is fetched per app, for the Layout-Tool with `npm run data` in `apps/layout-tool/`.
How a change gets in: [CONTRIBUTING.md](CONTRIBUTING.md). What comes next: the [roadmap](ROADMAP.md).

## Data and rule values

- **Only publicly viewable data underlies the repository.** It holds no project data of an operator or a client.
  What a test reads beyond it — a data set of one's own, the kilometrage lines — stays outside the repository,
  and the test is skipped where it is missing.
- **The rule catalogues** ([`packages/core/constraints/`](packages/core/constraints/README.md)) are based on the
  values of the DB guidelines (Ril 800.0110, 800.0120, 800.0130, 301), changed in places. They state the state of
  the art as the project sees it — **they are not the official values**. Binding are the guidelines of DB InfraGO
  in their current version.
- **The NTv2 grids** are fetched from [cdn.proj.org](https://cdn.proj.org) when the suite is built
  ([THIRD-PARTY.md](THIRD-PARTY.md)); they are not in the repository.

## Name

The project was called Open-Rail-Designer until it was renamed ([decision 0002](docs/decisions/0002-project-name.md)).

## Licence

Copyright 2026 Serigalan and the Rail-Across-Suite contributors; the simulation core in `sim/` and OSRD's
example vehicles also 2022 The OSRD Contributors.

- **Everything** — code, schemas, documentation, `architecture.svg` — under the
  [GNU Lesser General Public License v3.0 only](LICENSE) (`LGPL-3.0-only`), which builds on the
  [GNU General Public License v3.0](LICENSE-GPL) — the licence of OSRD, whose simulation core the suite carries
  ([decision 0001](docs/decisions/0001-one-repository-one-licence.md)).
- **Third-party material** keeps its own licence, listed in [THIRD-PARTY.md](THIRD-PARTY.md).

Contributions are made under this licence and signed off (`Signed-off-by:`) after the
[Developer Certificate of Origin](https://developercertificate.org/).
