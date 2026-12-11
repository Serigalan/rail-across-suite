# Rail-Across-Suite

*Railway planning across disciplines* — a modular open-source toolkit for railway infrastructure planning, built
around a shared data core. Short form: Rail-Across. Projects are exchanged as `.railacross` files.

![Rail-Across-Suite architecture](architecture.svg)

## Repository

One repository holds the core, every module and the server
([decision 0001](docs/decisions/0001-one-repository-one-licence.md)):

| Directory | Content |
|---|---|
| `packages/` | the Rail-Data-Core (its JavaScript face over the Rust crates) and the libraries the apps and the server share (point clouds, the suite's look `ui`) |
| `schemas/` | JSON Schema per domain, shared test vectors |
| `apps/` | the modules: the suite's start page, the Layout-Tool, the Signalling-Tool, the Fahrzeug-Editor, the Fahrplan-Editor — timetables and running times in one interface —, and the Simulation-Tool's old address leading on to it |
| `server/` | the project server's schema and HTTP tests, and the Node server they were written against, kept as reference ([server/README.md](server/README.md)) |
| `crates/desktop/` | the desktop app: the whole suite in one Tauri window, the project server in the same process without user management ([crates/desktop/README.md](crates/desktop/README.md)) |
| `sim/`, `crossover/`, `optimizer/` | Rust, built to WebAssembly for the browser: the running time simulation, the search of the extended switch connection, the track optimizer — splicing, reconnecting, optimizing, the alignment fit ([decision 0005](docs/decisions/0005-rust-computes-javascript-shows.md)) |
| `crates/` | the core's Rust crates, one cargo workspace with `sim/`, `crossover/` and `optimizer/` (`Cargo.toml` at the root); built as the core's WebAssembly module, and the project server for all modules, `crates/server` ([decision 0005](docs/decisions/0005-rust-computes-javascript-shows.md)) |
| `docs/` | data model, decisions, glossary, conventions |
| `tools/` | repository checks (`npm run check`, with the packages' lint, `npm run lint`) |

The JavaScript parts — apps, packages and the server's tests — are one npm workspace: `npm install` at the root installs
them all, `npm run check` checks the repository's rules. Data kept out of the history is fetched per app
([decision 0001](docs/decisions/0001-one-repository-one-licence.md)), for the Layout-Tool with `npm run data` in
`apps/layout-tool/`.

How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md).

## Data and rule values

- **Only publicly viewable data underlies the repository.** It holds no project data of an operator or a client.
  What a test reads beyond it — a data set of one's own, the kilometrage lines — stays outside the repository,
  and the test is skipped where it is missing.
- **The template *PEK Halle-Könnern (Testdaten)*** of the desktop app was rebuilt from aerial images. It is test
  data, to try the suite on: not planning data, and not to be used for anything but tests.
- **The rule catalogues** ([`packages/core/constraints/`](packages/core/constraints/README.md)) are based on the
  values of the DB guidelines (Ril 800.0110, 800.0120, 800.0130, 301), changed in places. They state the state of
  the art as the project sees it — **they are not the official values**. Binding are the guidelines of DB InfraGO
  in their current version.
- **The NTv2 grids** are fetched from [cdn.proj.org](https://cdn.proj.org) when the suite is built
  ([THIRD-PARTY.md](THIRD-PARTY.md)); they are not in the repository.

The project was called Open-Rail-Designer until it was renamed ([decision 0002](docs/decisions/0002-project-name.md)).

## Roadmap

The [roadmap](ROADMAP.md) starts with the Rail-Data-Core; how its data is structured and stored is proposed in
[docs/data-model.md](docs/data-model.md).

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
