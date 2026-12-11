// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The point cloud import as a WebAssembly module for the browser's import
//! worker (decision 0005): LAS, LAZ and E57 read, converted
//! to the project's plane and tiled by `crates/pointcloud`, as the server's
//! jobs do. The file is read and the tiles are written through the page, by
//! four functions it gives the module (`ra`): `read` (a worker's
//! `FileReaderSync`), `write` (an OPFS `FileSystemSyncAccessHandle`),
//! `progress` and `now`. Everything is synchronous, as only a worker may be.
//!
//! Called as the core's module is: `alloc` a buffer, write `{"op", "input"}`
//! as JSON into it, `run`, and read the answer — `{"ok": …}` or
//! `{"error"}` — from the pointer `run` returns and `result_len`.
//! `packages/pointcloud/src/native.js` does this for the JavaScript.

use std::cell::Cell;

use rail_across_pointcloud::crs::PlaneMapper;
use rail_across_pointcloud::draco::{DracoLayout, decode_part};
use rail_across_pointcloud::export::{ExportWriter, HeadStream, PointSink};
use rail_across_pointcloud::import::{
    CloudMeta, Header, IDLE_POINTS, Writer, import_levels, index_document, read_cloud_header, read_first_points, ready_summary,
};
use rail_across_pointcloud::source::Source;
use rail_across_pointcloud::{Error, Result};
use serde_json::{Map, Value, json};

#[cfg(target_arch = "wasm32")]
mod host {
    #[link(wasm_import_module = "ra")]
    unsafe extern "C" {
        /// Up to `len` bytes of the file from `offset` into `ptr`; how many there were.
        pub fn read(offset: f64, len: usize, ptr: *mut u8) -> usize;
        /// `len` bytes at `ptr` appended to the tiles of `level`; their offset there.
        pub fn write(level: u32, ptr: *const u8, len: usize) -> f64;
        /// Progress as JSON, `len` bytes at `ptr`.
        pub fn progress(ptr: *const u8, len: usize);
        /// Milliseconds, as `performance.now()`.
        pub fn now() -> f64;
    }
}

/// Outside WebAssembly there is no page: the crate builds (for the
/// workspace's checks) but reads nothing.
#[cfg(not(target_arch = "wasm32"))]
mod host {
    pub unsafe fn read(_offset: f64, _len: usize, _ptr: *mut u8) -> usize {
        0
    }
    pub unsafe fn write(_level: u32, _ptr: *const u8, _len: usize) -> f64 {
        0.0
    }
    pub unsafe fn progress(_ptr: *const u8, _len: usize) {}
    pub unsafe fn now() -> f64 {
        0.0
    }
}

/// The file the page has open, `size` bytes long.
struct PageFile {
    size: u64,
}

impl Source for PageFile {
    fn size(&self) -> u64 {
        self.size
    }
    fn read(&self, offset: u64, length: usize) -> Result<Vec<u8>> {
        let mut buf = vec![0u8; length];
        // SAFETY: the page writes at most `length` bytes into the buffer it is given.
        let n = unsafe { host::read(offset as f64, length, buf.as_mut_ptr()) };
        buf.truncate(n.min(length));
        Ok(buf)
    }
}

/// The tiles of one level, written by the page.
struct PageTiles {
    level: u32,
}

impl Writer for PageTiles {
    fn append(&mut self, bytes: &[u8]) -> Result<u64> {
        // SAFETY: the page reads `bytes.len()` bytes from the pointer, during the call.
        let at = unsafe { host::write(self.level, bytes.as_ptr(), bytes.len()) };
        if at.is_finite() && at >= 0.0 {
            Ok(at as u64)
        } else {
            Err(Error::msg("the tiles could not be written"))
        }
    }
}

fn post_progress(value: &Value) {
    let text = value.to_string();
    // SAFETY: the page reads `text.len()` bytes from the pointer, during the call.
    unsafe { host::progress(text.as_ptr(), text.len()) };
}

/// Progress is posted at most this often [s], and at the end.
const PROGRESS_EVERY: f64 = 0.25;

fn page_file(input: &Value) -> PageFile {
    PageFile {
        size: input["size"].as_f64().unwrap_or(0.0).max(0.0) as u64,
    }
}

/// The levels `input.levels` of the file into the page's tile files, in one
/// pass, progress posted on the way: each level's index body, by level.
fn import_by_page(source: &PageFile, header: &Header, mapper: Option<&dyn Fn(f64, f64) -> (f64, f64)>, input: &Value) -> Result<Vec<(usize, Value)>> {
    let n = rail_across_js::number;
    let levels: Vec<usize> = input["levels"]
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_u64).map(|l| l as usize).filter(|l| *l <= 4).collect())
        .unwrap_or_default();
    if levels.is_empty() {
        return Err(Error::msg("no level to import"));
    }
    let mut tiles: Vec<PageTiles> = levels.iter().map(|&l| PageTiles { level: l as u32 }).collect();
    let writers: Vec<&mut dyn Writer> = tiles.iter_mut().map(|t| t as &mut dyn Writer).collect();
    let last = Cell::new(f64::NEG_INFINITY);
    let mut on_progress = |p: rail_across_pointcloud::import::ImportProgress| {
        let done = p.read.total_bytes > 0.0 && p.read.bytes >= p.read.total_bytes;
        if !done && p.elapsed - last.get() < PROGRESS_EVERY {
            return;
        }
        last.set(p.elapsed);
        post_progress(&json!({
            "bytes": n(p.read.bytes), "totalBytes": n(p.read.total_bytes),
            "points": n(p.read.points), "totalPoints": n(p.read.total_points),
            "kept": p.kept, "bytesWritten": p.bytes_written,
            "elapsed": n(p.elapsed), "remaining": p.remaining.map(n).unwrap_or(Value::Null),
        }));
    };
    import_levels(
        source,
        header,
        mapper,
        writers,
        &levels,
        input["idlePoints"].as_u64(),
        Some(&mut on_progress),
        None,
    )
}

/// Operation `op` on `input`.
fn run_op(op: &str, input: &Value) -> Result<Value> {
    let n = rail_across_js::number;
    match op {
        // The header of the file: `{ size }`.
        "header" => Ok(read_cloud_header(&page_file(input))?.to_json()),
        // The first `n` points, as `[{ x, y, z, intensity }]`: `{ size, n }`.
        "firstPoints" => {
            let source = page_file(input);
            let header = read_cloud_header(&source)?;
            let count = input["n"].as_f64().filter(|x| *x > 0.0).unwrap_or(0.0) as usize;
            let points = read_first_points(&source, &header, count)?;
            Ok(Value::Array(
                points
                    .iter()
                    .map(|p| json!({ "x": n(p[0]), "y": n(p[1]), "z": n(p[2]), "intensity": n(p[3]) }))
                    .collect(),
            ))
        }
        // How fine the file is, and how big its export file would be at each
        // resolution offered (`resolution::analyse`): `{ size }`.
        "resolution" => {
            let source = page_file(input);
            let header = read_cloud_header(&source)?;
            rail_across_pointcloud::resolution::analyse(&source, &header)
        }
        // The file thinned to `voxel` [m] (null: every point, packed as LAZ) —
        // the export file, made before an upload (`export::write_export`): its
        // bytes after the head appended to "tiles" 0 as they come, the head
        // answered last, base64. `{ size, voxel }`; progress `{ share }`.
        "thin" => {
            let source = page_file(input);
            let header = read_cloud_header(&source)?;
            let voxel = input["voxel"].as_f64();
            let mut sink = PageTiles { level: 0 };
            let mut each = |bytes: &[u8]| sink.append(bytes).map(|_| ()).map_err(|e| std::io::Error::other(e.message()));
            // SAFETY: host::now only reads the clock.
            let mut last = f64::NEG_INFINITY;
            let mut progress = |share: f64| {
                let t = unsafe { host::now() };
                if t - last >= PROGRESS_EVERY * 1000.0 || share >= 1.0 {
                    last = t;
                    post_progress(&json!({ "share": share }));
                }
            };
            let (head, s) = rail_across_pointcloud::export::write_export(&source, &header, voxel, &mut each, &mut progress)?;
            Ok(json!({
                "head": rail_across_pointcloud::base64::encode(&head),
                "points": s.points, "bytes": s.bytes, "voxel": s.voxel, "pointFormat": s.point_format,
            }))
        }
        // The planes in a patch of points (planes.rs): the points as the "file",
        // x, y, z as little-endian f64 one after the other; each point's plane
        // (1, 2, …; 0 none), a byte each, appended to "tiles" 0. `{ size,
        // threshold, minPoints, maxPlanes, link }`; answers the planes.
        "planes" => {
            let source = page_file(input);
            let bytes = source.read(0, source.size() as usize)?;
            let points: Vec<[f64; 3]> = bytes
                .as_chunks::<24>()
                .0
                .iter()
                .map(|c| std::array::from_fn(|k| f64::from_le_bytes(std::array::from_fn(|b| c[8 * k + b]))))
                .collect();
            let options = rail_across_pointcloud::planes::PlaneOptions::from_json(input);
            let (planes, labels) = rail_across_pointcloud::planes::detect_planes(&points, &options);
            PageTiles { level: 0 }.append(&labels)?;
            Ok(Value::Array(planes.iter().map(|p| p.to_json()).collect()))
        }
        // A grid the page has read (proj4js's `subgrids`), for the conversion: `{ key, subgrids }`.
        "loadGrid" => {
            rail_across_geom::coords::load_grid_json(input);
            Ok(json!(true))
        }
        // The levels of the file into the page's tile files, the points converted from
        // `sourceCrs` to `targetCrs`: `{ size, levels, sourceCrs, targetCrs, idlePoints? }`.
        // Answers each level's index body, by level.
        // The levels of the file as the server prepares them, for the browser's
        // local version (decision 0030): in the file's own plane, each
        // level's index made whole for `cloud` (the row: `{ id, name, crs,
        // heightEpsg, createdAt, fileName, fileSize, format }`). `{ size,
        // levels, cloud }`; answers `{ indexes: { level: index }, ready }`, ready
        // what the row then says of its levels (`import::ready_summary`).
        "prepare" => {
            let meta = CloudMeta::from_json(&input["cloud"]).ok_or_else(|| Error::msg("the cloud's row is incomplete"))?;
            let source = page_file(input);
            let header = read_cloud_header(&source)?;
            let bodies = import_by_page(&source, &header, None, input)?;
            let indexes: Vec<(usize, Value)> = bodies.iter().map(|(l, b)| (*l, index_document(b, &header, &meta))).collect();
            let ready = ready_summary(&indexes);
            let mut out = Map::new();
            for (level, index) in indexes {
                out.insert(level.to_string(), index);
            }
            Ok(json!({ "indexes": out, "ready": ready }))
        }
        // The Draco parts of a container's cloud — the "file" the parts back to
        // back, `parts` their lengths, laid out as `draco` (its clouds.json) —
        // as one LAZ file of every point, as the server makes it before it
        // prepares such a cloud (`clouds/jobs.rs`), for the browser's local
        // version: its bytes after the first `head` appended to "tiles" 0 as
        // they come, those `head` bytes answered last, base64. `{ size, parts,
        // draco, head }`; progress `{ share }`.
        "fromDraco" => {
            let layout = DracoLayout::from_json(&input["draco"]).ok_or_else(|| Error::msg("the cloud's Draco layout is missing"))?;
            let parts: Vec<u64> = input["parts"]
                .as_array()
                .map(|p| p.iter().filter_map(Value::as_u64).collect())
                .unwrap_or_default();
            let source = page_file(input);
            if parts.is_empty() || parts.iter().sum::<u64>() != source.size() {
                return Err(Error::msg("the Draco parts do not make up the file"));
            }
            let head = input["head"].as_u64().filter(|h| *h >= 1024).unwrap_or(4096);
            let mut sink = PageTiles { level: 0 };
            let mut each = |bytes: &[u8]| sink.append(bytes).map(|_| ()).map_err(|e| std::io::Error::other(e.message()));
            let mut out = HeadStream::new(head, &mut each);
            let mut last = f64::NEG_INFINITY;
            let summary = {
                let mut w = ExportWriter::points(layout.rgb, &mut out, None, IDLE_POINTS)?;
                let mut at = 0u64;
                for (i, len) in parts.iter().enumerate() {
                    let batch = decode_part(&source.read(at, *len as usize)?, &layout)?;
                    for k in 0..batch.count {
                        w.add(&batch, k, batch.x[k], batch.y[k], batch.z[k]);
                    }
                    w.batch_done();
                    at += len;
                    // SAFETY: host::now only reads the clock.
                    let t = unsafe { host::now() };
                    if t - last >= PROGRESS_EVERY * 1000.0 || i + 1 == parts.len() {
                        last = t;
                        post_progress(&json!({ "share": (i + 1) as f64 / parts.len() as f64 }));
                    }
                }
                w.finish()?
            };
            Ok(json!({
                "head": rail_across_pointcloud::base64::encode(&out.finish()?),
                "points": summary.points, "bytes": summary.bytes, "pointFormat": summary.point_format,
            }))
        }
        "importLevels" => {
            let source = page_file(input);
            let header = read_cloud_header(&source)?;
            let (from, to) = (input["sourceCrs"].as_i64().unwrap_or(0), input["targetCrs"].as_i64().unwrap_or(0));
            let mapper = if from != to && from != 0 && to != 0 {
                Some(PlaneMapper::new(from, to)?)
            } else {
                None
            };
            let map = mapper.as_ref().map(|m| move |e: f64, nn: f64| m.map(e, nn));
            let bodies = import_by_page(&source, &header, map.as_ref().map(|m| m as &dyn Fn(f64, f64) -> (f64, f64)), input)?;
            let mut out = Map::new();
            for (level, body) in bodies {
                out.insert(level.to_string(), body);
            }
            Ok(Value::Object(out))
        }
        _ => Err(Error::msg(format!("unknown operation {op}"))),
    }
}

thread_local! {
    static RESULT_LEN: Cell<usize> = const { Cell::new(0) };
}

fn host_clock() -> f64 {
    // SAFETY: the page's clock, a plain number.
    unsafe { host::now() / 1000.0 }
}

/// One request as JSON text, answered as JSON text: `{"ok": …}` or `{"error"}`.
pub fn dispatch(request: &str) -> String {
    rail_across_pointcloud::set_clock(host_clock);
    let answer = match serde_json::from_str::<Value>(request) {
        Ok(req) => {
            let op = req.get("op").and_then(Value::as_str).unwrap_or("");
            match run_op(op, req.get("input").unwrap_or(&Value::Null)) {
                Ok(value) => json!({ "ok": value }),
                Err(e) => json!({ "error": e.message() }),
            }
        }
        Err(err) => json!({ "error": format!("invalid request: {err}") }),
    };
    answer.to_string()
}

/// Allocates `len` bytes in the module's memory.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// Frees `len` bytes at `ptr`, allocated by `alloc` or returned by `run`.
///
/// # Safety
/// `ptr` and `len` must come from `alloc(len)` or from `run` and `result_len`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    // SAFETY: the caller hands back a buffer of this module of that capacity.
    unsafe { drop(Vec::from_raw_parts(ptr, 0, len.max(1))) };
}

/// Runs the request of `len` bytes at `ptr` (and frees them); returns the
/// answer's JSON, whose length `result_len` tells.
///
/// # Safety
/// `ptr` must come from `alloc(len)` and hold `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn run(ptr: *mut u8, len: usize) -> *mut u8 {
    // SAFETY: the caller wrote `len` bytes into a buffer from `alloc(len)`.
    let input = unsafe { Vec::from_raw_parts(ptr, len, len.max(1)) };
    let output = match std::str::from_utf8(&input) {
        Ok(request) => dispatch(request),
        Err(_) => r#"{"error":"the request is not UTF-8"}"#.to_string(),
    };
    let bytes = output.into_bytes();
    let len = bytes.len();
    RESULT_LEN.with(|l| l.set(len));
    let out = alloc(len);
    // SAFETY: `out` has room for `len` bytes, which do not overlap `bytes`.
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, len) };
    out
}

/// The length of the last answer `run` returned.
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    RESULT_LEN.with(|l| l.get())
}
