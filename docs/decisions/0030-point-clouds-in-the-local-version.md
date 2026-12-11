# 0030 — Point clouds in the local version: the browser is the server

Status: **accepted** · the router's routes in the browser
([`routes/clouds.rs`](../../crates/server/src/routes/clouds.rs): `local_ready`, `LOCAL_FILE`, `LOCAL_REMOVE`), the ops
`prepare` and `fromDraco` of [`crates/pointcloud-wasm`](../../crates/pointcloud-wasm/src/lib.rs), the preparing worker
([`packages/pointcloud/src/local/`](../../packages/pointcloud/src/local/): `prepareWorker.js`, `localClouds.js`), the
Layout-Tool's `cloudUpload.js` (`runLocalPrepare`), the start page's `localCloudImport.js`, the local version's
service worker [`local-sw.js`](../../apps/home/public/local-sw.js)

## Decision

1. **In the local version the browser is the server**, as the server's own process is in the desktop app. A cloud
   is loaded there as on a server — the same form, the same list, the same tiles — and kept in this browser. This
   narrows decision [0028](0028-front-page-and-local-version.md) (point 4: the clouds' import was greyed out) and
   keeps decision [0003](0003-one-suite-one-server.md)'s rule that a cloud lies on the project server: the local
   version's server is this browser.
2. **The page prepares the delivery, the router keeps its row.** `POST …/clouds` makes the row (status
   `uploading`) as on a server; nothing is uploaded. The Layout-Tool's worker reads the chosen file where it lies
   (`FileReaderSync`) and prepares it with the server's own code (`import::import_levels`, op `prepare`): the voxel
   levels L1–L4, the original L0 only when ticked, in the file's own plane, each level's index made whole as the
   server's job makes it (`import::index_document`). It writes them through synchronous access handles into the
   origin's private file system, `local-clouds/<project>/<cloud>/` (`tiles-L1.bin`, `index-L1.json`, as on the
   server's disk), and reports `POST …/clouds/:cid/ready` with what the row then says of its levels
   (`import::ready_summary`). One aborted or failed is deleted; one whose page was closed stays `uploading` and is
   prepared anew from the file chosen again.
3. **The service worker reads the files.** The router answers `…/:level/index`, `…/tiles` and `…/ranges` of a ready
   cloud, after its usual checks, with the file's path in `X-RA-Local-File` — for ranges, them, checked, as the
   body — and the service worker answers with the file's bytes. A deleted cloud's answer carries
   `X-RA-Local-Remove`, and the worker removes its folder. The rest of the Layout-Tool reads the clouds as it reads
   a server's: the cross section, the clearance check and scan, the rail trace, the 3D view, re-referencing (its
   routes only write rows). The tile cache (OPFS) is not used beside them.
4. **Up to 100 million points.** The router refuses more (`cloud_local_limit`), and the form says so before:
   preparing runs at some 0.57 million points a second without the original, 0.31 million with it (measured with
   the module in Node, one core), so the largest delivery takes about three to five minutes. Memory stays at a few
   hundred megabytes, the file read in parts. The form estimates the space — about 4 bytes a point for the voxel
   levels at most, 4.2 more for the original — against what the browser says it has (`navigator.storage.estimate`).
5. **Still the online version's**: uploads to keep the raw file, thinning before sending, the export file and the
   `.railacross` container with its clouds, long runs as server jobs (the page runs them on the tiles, as for a
   member without the right), and share links. The router still refuses a container's cloud as it comes
   (`browser_off`: Draco parts, a transformation brought along) — the page takes it in instead (point 7).
6. **The database's file does not carry the clouds.** Loading a database file in the local version's place keeps
   the folders of the clouds it knows (this browser's own backup loaded again) and removes the others; emptying
   it removes every cloud.

7. **A container's clouds are prepared on import.** Importing a `.railacross` with clouds in
   the local version, the start page prepares each as the Layout-Tool prepares a delivery (`localCloudImport.js`,
   the worker of `@rail-across/pointcloud/local`): the row made as a LAZ file's, the levels L1–L4 from the
   container's file, reported ready, and the transformation in force when it was saved added after. A cloud saved
   compressed — Draco parts — is made a LAZ file of every point first, in the cloud's folder, as the server makes it
   (op `fromDraco` of the point cloud module, which carries the Draco decoder for it), and that file removed once
   prepared. A cloud over the limit (`cloud_local_limit`) or larger than the room the browser says it has is left
   out, and the message names it.

## Why

- **Trying it with one's own data.** A delivery of a few hundred metres to a kilometre is what a first look needs,
  and it needs no account and sends nothing away.
- **One preparation, one reader.** The page runs the server's code and writes the server's files; the router keeps
  the server's rows and checks. No second store of clouds beside the server's, as the old browser import was
  (removed when clouds went to the server).
- **The page, not the service worker, prepares.** Only a dedicated worker may read a file and write the private file
  system synchronously, as the module asks; a service worker is stopped by the browser when it pleases.

## What it costs

- The clouds lie in the browser's storage, which the browser may clear under pressure (the worker asks for it to be
  kept); the backup file does not carry them.
- Preparing takes the page: closed meanwhile, the delivery is prepared again from the start.
- A cloud prepared locally reaches the online version only by loading its delivery there again.
