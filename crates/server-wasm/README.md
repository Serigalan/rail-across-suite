# rail-across-server-wasm

The project server's router (`crates/server`, without its feature `native`) as one WebAssembly module: the
local version of the suite in the browser ([decision 0028](../../docs/decisions/0028-front-page-and-local-version.md)).
The start page's service worker (`apps/home/public/local-sw.js`) answers every request under `/api` with it;
its interface is described in `src/lib.rs`. SQLite comes compiled with it (sqlite-wasm-rs, through rusqlite),
which needs clang for the target `wasm32-unknown-unknown`.

```bash
cargo build --release -p rail-across-server-wasm --target wasm32-unknown-unknown
node apps/home/scripts/local-server.mjs    # the same, copied to apps/home/public/local-server.wasm
```
