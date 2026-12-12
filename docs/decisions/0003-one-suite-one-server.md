# 0003 — One suite on one server, signing in first, modules named by their task, one build, each part deployed on its own

Status: **accepted**

## Decision

1. **Rail-Across-Suite is one application on one server.** Its start page, every module's pages (each under its
   own path: the Layout-Tool under `/layout/`) and the project server run behind one address. The project server
   is one Rust program (`crates/server`, 0005) behind Caddy; the deployment is the suite's (`deploy/`).
2. **Signing in comes before the online suite.** Nothing of it opens without a session: the server asks the
   project server for every page and shows the sign-in page in its place until one is signed in — at the root the
   front page, which leads on to signing in or to the local version (decision 0028). A start password is changed
   there before anything opens. One account for every module. Open without a session are only the sign-in page,
   the front page, the built files they and the pages load, the local version under `/local/` (0028), and the
   entry of the Layout-Tool's read-only share links, whose holders have no account.
3. **The suite manages what is the suite's:** the account (password, signing out) and the users with their roles
   and the modules' rights (`apps/home`, `#/admin`). A module has no sign-in or user administration of its own.
4. **Modules are named by their task**, each an app of its own (`apps/<name>`), on the start page as a tile:

   | Module | Path | What it does |
   |---|---|---|
   | Layout-Tool | `/layout/` | the alignment (0008) |
   | Civil-Tool | `/civil/` | the civil layer; the Layout-Tool's app opened as the Civil-Tool |
   | Signalling-Tool | `/signalling/` | the signalling layer (0009) |
   | Catenary-Tool | `/catenary/` | the electrification layer |
   | Noise-Study-Tool | `/noise/` | the noise layer: trains by direction, receivers, levels (0016) |
   | Fahrzeug-Editor | `/vehicles/` | the vehicles (0012) |
   | Fahrplan-Sim | `/timetable/`, `/simulation/` | the Fahrplan-Editor and the Simulation-Tool, one tile (0012) |
   | Kapazitäts-Sim | `/capacity/` | capacity after UIC 406 (0013) |
   | Baubetriebs-Sim | `/construction/` | the net day by day, construction scenarios (0014) |

5. **There is one build: the one with the project server.** It runs behind Caddy on the server, or with the
   server in the process in the **desktop app** (Tauri, `crates/desktop`): the window loads the suite from its own
   URI scheme, answered by the server's router in its local mode, without a port and without Node. The same build
   runs once more in the browser alone, under `/local/`: the server's router compiled to WebAssembly in a service
   worker, in its local mode (decision 0028).
6. **Work done in one go runs in the server's crate**, native on the server and native in the desktop app: the
   MDB import, the plan's PDF, the point cloud jobs. What answers while someone edits runs in the core's module in
   the page (0005).
7. **The plan carries the suite's mark.** The compact title block is headed by the Rail-Across mark and
   "Rail-Across-Suite" (`packages/plan`, `planTitleBlock.js`), unless the project gives a logo and name of its
   own (decision 0031).
8. **Each part of the suite is deployed on its own** — the start page, every module's app, the project server
   (`deploy/deploy.sh --module <name>`, the parts in `MODULES` of `deploy/lib.sh`; without it all of them). An app
   is built from the state the checkout has then and keeps it until it is deployed again; the others stay as they
   are, and only the project server's deploy restarts the services. Each part's state is kept on the server
   (`deploy.sh --status`) and beside its page (`version.json`). The core's module, which every page loads from the
   site's root, is named by its content (`rail_across_core-<hash>.wasm`, the hash baked into the page as it is
   built): an app built from an earlier state keeps the module it was built with, apps of the same state share one
   file, and a module no app names any more is removed. Production takes a part only from a released tag
   (`--ref prod-…`), as it takes the whole suite.

## Why

- **One account, one place.** Users who plan track layout, signalling and timetables in the same project sign in
  once and are managed once.
- **No project to see before signing in.** The front page says what the suite is, never what a project holds;
  the local version shows only what its user made in their own browser.
- **A module is a part, not a product.** The names say what each part does inside the suite.
- **One build.** Two builds kept every part of the app split in two and a second store beside the working copies;
  the desktop app does what the local build did, with the server's checks and jobs.
- **A part updated without the others.** A fix to one module reaches its users without rebuilding, retesting
  and restarting the rest; a module that is not ready yet stays where it was while another goes ahead. An app is
  files: replacing them interrupts no one's session.

## What it costs

- The server's site configuration asks the project server for every page that is not open — one small request
  each, answered from the session table.
- Data kept in browsers keeps its internal names (`olt-…` storage keys), so nothing kept is lost.
- Working together and the large data (point clouds, the terrain, the MDB import) need the server or the desktop
  app; the local version in the browser has them greyed out (0028), point clouds up to 100 million points
  excepted, which this browser prepares and keeps as its server (0030).
- Parts of different states run side by side against one project server: the server keeps answering what an
  earlier app asks, and a new app's request comes only once the server that answers it is deployed.
  `deploy.sh` warns where an app and the running server were built from states whose server differs
  (`SERVER_PATHS` in `lib.sh`): then both go together. Data a newer app writes is read by an older one only as far
  as the format allows (0006).
- A browser that opens apps of different states loads the core's module once for each state (some 7 MB each).
