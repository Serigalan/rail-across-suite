# Third-party material

Material in this repository that is not the project's own work keeps its own licence. This list names each such
item, where it comes from and under which terms it is redistributed. Add an entry with every new item.

The entries below arrived with the move of the Layout-Tool (roadmap, phase 0).

## NTv2 transformation grids

The grids transform historic German datums to ETRS89. They are the GeoTIFF conversions of the
[PROJ-data](https://github.com/OSGeo/PROJ-data) package, identical to its files (SHA-256 checked for all four
against cdn.proj.org). They are not in the repository's history: `apps/layout-tool/tools/data.mjs` fetches them
by the hashes in `apps/layout-tool/data.json` from cdn.proj.org, on every build that lacks them.
Licence and source as PROJ-data states them:

| File | Area | Source | Licence |
|---|---|---|---|
| `de_adv_BETA2007.tif` | Germany | Arbeitsgemeinschaft der Vermessungsverwaltungen der Länder (AdV), via [BKG](http://crs.bkg.bund.de/crseu/crs/descrtrans/BeTA/de_dhdn2etrs_beta.php) | "Free redistribution is allowed and welcome" (AdV) |
| `de_hvbg_hessen_HeTA2010.tif` | Hessen | Hessische Verwaltung für Bodenmanagement und Geoinformation (HVBG) | [Datenlizenz Deutschland – Namensnennung – 2.0](https://www.govdata.de/dl-de/by-2-0) |
| `de_lgvl_saarland_SeTa2016.tif` | Saarland | Landesamt für Vermessung, Geoinformation und Landentwicklung Saarland (LVGL) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `de_tlbg_thueringen_NTv2gridTH.tif` | Thüringen | Thüringer Landesamt für Bodenmanagement und Geoinformation (TLBG), [Geoportal Thüringen](https://geoportal.thueringen.de/gdi-th/download-offene-geodaten/ntv2-gittertransformation) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

Attribution: "NTv2 grids © AdV, HVBG Hessen (dl-de/by-2-0), LVGL Saarland (CC BY 4.0), TLBG Thüringen
(CC BY 4.0); GeoTIFF conversion by the PROJ project".

## Kilometrage data

The kilometrage lines the Layout-Tool shows (`tiles/km/`, `tiles/km_linie.pmtiles`) are **for tests
only**. They are neither in this repository nor in its history, and no build ships them: whoever has them puts them
into `apps/layout-tool/tiles/`, from where `tools/data.mjs` links them into the app. A test fixture taken from
them names its source where it lies.

## Signal aspects of PlanPro

The catalogue of signal aspects (`packages/core/constraints/db-ril-301.json`, `begriffe`) lists the 192 aspects
of PlanPro 1.10.0.3.3's `Signalbegriffe_Ril_301.xsd` by their names there, with their short names, their titles
(the XSD's Langbezeichnung, else the first clause of its Beschreibung) and the symbols its enumerations allow
([decision 0009](docs/decisions/0009-signalling.md)). The PlanPro export (`crates/planpro/src/write.rs`)
names the objects, attributes and enumeration values of PlanPro 1.10.0.3 it writes, and the order of the
Container, as the XSD has them. No file of PlanPro is in the repository; the export was checked against the XSD
outside it. PlanPro is
published by DB InfraGO under the RailPL V1.1 licence; whether that licence covers these facts taken into a
catalogue under LGPL-3.0-only has not been checked yet.

## Libraries built into the crossover module

The Layout-Tool's search of the extended switch connection (`crossover/`, built into
`apps/layout-tool/public/crossover/` by `apps/layout-tool/tools/crossover.mjs`) contains the Rust crate
[slsqp](https://crates.io/crates/slsqp) 1.0.2, © 2023 Rémi Lafage, under the MIT licence
(`crossover/LICENSES/slsqp-MIT.txt`, beside the module as `LICENSE-slsqp.txt`). It translates the SLSQP of
[NLopt](https://github.com/stevengj/nlopt) (S. G. Johnson), from Dieter Kraft's ACM Algorithm 733, which the ACM
released under the BSD licence — the code scipy uses.

## Libraries built into the point cloud crate

`crates/pointcloud` (the server's point clouds, decision 0005) is built with the Rust crates
[laz](https://crates.io/crates/laz) 0.9 (laz-rs, a port of LASzip, © Thomas Montaigu, under Apache-2.0),
[flate2](https://crates.io/crates/flate2) 1.1 and its backend
[miniz_oxide](https://crates.io/crates/miniz_oxide) 0.9 (both under MIT or Apache-2.0, miniz_oxide also Zlib).
With its feature `draco` — the project server's, for the container's compressed clouds; not the browser's
module — also with [draco-core](https://crates.io/crates/draco-core) 2.5 (a Rust port of Google's
[Draco](https://google.github.io/draco/), under Apache-2.0).

## Libraries built into the project server

`crates/server` (decision 0005) is built with, among others, [axum](https://crates.io/crates/axum),
[tokio](https://crates.io/crates/tokio), [tokio-util](https://crates.io/crates/tokio-util) (MIT),
[rusqlite](https://crates.io/crates/rusqlite) (MIT) with SQLite itself built in (public domain),
[argon2](https://crates.io/crates/argon2), [sha2](https://crates.io/crates/sha2),
[rand](https://crates.io/crates/rand), [tiff](https://crates.io/crates/tiff),
[zip](https://crates.io/crates/zip), [image-webp](https://crates.io/crates/image-webp),
[ureq](https://crates.io/crates/ureq), [crc32fast](https://crates.io/crates/crc32fast) and
[libc](https://crates.io/crates/libc) — each under MIT or Apache-2.0 (or both); `cargo tree -p
rail-across-server` lists the rest.

Its router as the local version's WebAssembly module (`crates/server-wasm`, decision 0028) builds SQLite with
[sqlite-wasm-rs](https://crates.io/crates/sqlite-wasm-rs) (MIT; SQLite public domain) and takes its randomness
through [getrandom](https://crates.io/crates/getrandom) (MIT or Apache-2.0).

## Used, not included

| Software | Used for | Licence |
|---|---|---|
| [OSRD](https://github.com/OpenRailAssociation/osrd), OpenRail Association | exchange: the Layout-Tool reads and writes its RailJSON; the suite does not run it ([decision 0013](docs/decisions/0013-capacity.md)) | LGPL-3.0 |

## OSRD's work in the repository

Under OSRD's licence, LGPL-3.0, which is the suite's ([decision 0001](docs/decisions/0001-one-repository-one-licence.md)):

| What | Where | From OSRD |
|---|---|---|
| The envelope simulation, ported from Kotlin/Java to Rust — every file names the OSRD files it comes from | `sim/`; its WebAssembly module is built by `packages/running-times/scripts/sim.mjs` into `public/sim/` of the Fahrplan-Editor (which computes a single train's running time too, what the Simulation-Tool did) and goes with each build beside its `NOTICE.txt` and the licence texts, a file of its own that can be replaced ([decision 0011](docs/decisions/0011-running-times.md)) | `core/` at commit `fda69ee1`, © 2022 The OSRD Contributors |
| The eleven example vehicles, unchanged | `packages/vehicles/data/osrd/`, the suite's built-in vehicles ([decision 0012](docs/decisions/0012-operations-timetables-and-vehicles.md)) | `tests/data/rolling_stocks/realistic/` at the same commit |

## Project pictures

The default project pictures (`apps/home/public/project-images/`) use country outlines from [Natural Earth](https://www.naturalearthdata.com) 1:50m
(public domain) and pictograms from [Font Awesome Free](https://fontawesome.com) 7.3.1
([CC BY 4.0](https://fontawesome.com/license/free)).

## Not third-party

- `Leitfaden_Trassierung.pdf` and its HTML versions are the project's own work, under LGPL-3.0-only like the
  rest of the project (published under CC BY 4.0 before decision 0001).
- **The rule catalogues** (`packages/core/constraints/`) are the project's own. Their values are based on those of
  the DB guidelines (Ril 800.0110, 800.0120, 800.0130, 301), changed in places; they state the state of the art
  as the project sees it and are **not the official values** of the guidelines. Binding are the guidelines of
  DB InfraGO in their current version.
- **The template *PEK Halle-Könnern (Testdaten)*** (`apps/home/public/templates/`) was rebuilt from aerial images.
  It is test data, to try the suite on — not planning data, and not to be used for anything but tests.
- **Only publicly viewable data underlies the repository**: no project data of an operator or a client is in it.
  What tests read beyond it (a data set of one's own, the kilometrage lines) stays outside the repository, and
  those tests are skipped where it is missing.
