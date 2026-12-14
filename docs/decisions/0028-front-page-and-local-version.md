# 0028 — A front page for everybody, and the suite once more in the browser alone

Status: **accepted** · the front page [`apps/home/welcome/`](../../apps/home/welcome/index.html)
([`Welcome.jsx`](../../apps/home/src/Welcome.jsx)), the local version's worker
[`local-sw.js`](../../apps/home/public/local-sw.js) and server
[`crates/server-wasm`](../../crates/server-wasm/src/lib.rs), the site
[`deploy/templates/Caddyfile`](../../deploy/templates/Caddyfile)

## Decision

1. **A front page says what Rail-Across is**, open to everybody: the way into the local version, pictures of the
   suite, its modules, what the online version adds — and signing in (to the suite, for whoever is signed in). Caddy
   answers the root with it where there is no session; it lies under `/welcome/` for everybody. Every other page of
   the online suite still opens only with a session (decision 0003).
2. **The local version is the same build under `/local/`**, open to everybody: the start page and every module's
   app, unchanged. Its project server is the online one's router (`crates/server`) compiled to WebAssembly
   (`crates/server-wasm`), SQLite compiled with it, in its local mode — one implicit user, no sign-in, no user
   administration, as in the desktop app. A service worker with the scope `/local/` answers every request under
   `/api` of those pages with it, and fetches the suite's files from the server under `/local/` with the header
   `X-RA-Local`, keeping them in its cache: once loaded, the local version opens without a network.
3. **Its data stay in that browser.** The database lies in the worker's memory and is kept in IndexedDB after
   every request that wrote to it; a new worker starts from that copy. The start page's menu *Lokal im Browser*
   saves it as one file (`.sqlite`), loads such a file in its place and empties it. Projects go to the online
   version and back as `.railacross` files, as between servers.
4. **What needs the online server is shown greyed out, not left out** (`OnlineOnly` of `@rail-across/ui`, with the
   note *Nur in der Online-Version*): the share links, the MDB import, OSRD's nets — and, until decision
   [0030](0030-point-clouds-in-the-local-version.md) let the page prepare them, the point clouds' import. The
   router of the local version answers their routes `501 browser_off` and the list of long runs empty
   (`Settings::browser`); the Länder's DGM1 — heights and relief — is not offered there, the terrain takes its
   other sources.
5. **The first visit installs the worker.** A page under `/local/` asked for without it — no `X-RA-Local` —
   gets `local-start.html`, which registers the worker, waits until it answers the page and loads it again. The
   project server's static site (the desktop app, `serve --static`) does the same.
6. **Built with the suite.** `deploy.sh` builds the module (`apps/home/scripts/local-server.mjs`) beside the start
   page; it needs clang for the target `wasm32-unknown-unknown`, which `setup.sh` installs. Without it the suite
   deploys all the same and the local version cannot start. `deploy.sh` renders Caddy's site block again and
   reloads a system Caddy where it changed.
7. **Templates on a new database.** The start page makes the files of its `public/templates/` templates of a
   new database — in the local version and in the desktop app alike (`apps/home/src/localTemplates.js`), once
   per database, so that one deleted stays deleted.

## Why

- **Trying it needs no account.** Who wants to see what the suite does opens it and works, on their own device;
  an account is for working together and for the large data only a server holds.
- **One server, one build.** The local version is not a second store beside the working copies — what decision
  0003 rejected in the old local build — but the server's own router and database, compiled once more. What the
  online suite checks on writing, the local one checks the same way.
- **Greyed out rather than gone.** Who uses the local version sees what the online one adds.

## What it costs

- The front page and the suite's built files are open: anybody sees what the suite holds, never a project.
- The module is some 6 MB; the first visit loads it once, later ones from the cache.
- The database is written whole into IndexedDB after every write — fine for projects of some megabytes; a
  browser may still drop the data under pressure (the worker asks for persistent storage).
- Online and local version share the origin: the Layout-Tool's working copies in IndexedDB lie side by side,
  told apart by their projects' ids.
