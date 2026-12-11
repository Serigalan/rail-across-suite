// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The project server's router as one WebAssembly module (decision 0028): the
//! browser's local version of the suite. The page's service worker
//! (`apps/home/public/local-sw.js`) answers every request under /api with it.
//! The server runs in its local mode, as in the desktop app: no sign-in, no
//! user management, one implicit local user. The database lies in memory
//! (SQLite compiled for WebAssembly); the worker keeps a copy of it in the
//! browser's IndexedDB and hands it back on the next start.
//!
//! No bindings generator, as the core's module: the caller allocates a buffer
//! with `alloc`, writes into it and calls an export, which frees it; an export
//! that answers with bytes returns their pointer, `result_len` their length,
//! and the caller frees them with `dealloc`.
//!
//! - `start(ptr, len)`: opens the database from the copy of `len` bytes (none:
//!   a new one), brings its schema up to date, 0 when it went well, else the
//!   message from `result_len` bytes at `last_error()`.
//! - `call(ptr, len)`: one request — a u32 (little-endian) length, that many
//!   bytes of JSON `{"method","url","headers":[[k, v]…]}`, then the body — and
//!   its answer: a u32 status, a u32 length, the headers' JSON, then the body.
//! - `export()`: the database as one file's bytes, for the worker to keep.
//! - `changed()`: 1 where a request wrote to the database since the last export.
//!
//! The page supplies the clock (`ra_host_now`) and randomness (`ra_host_random`).
//! Built for any other target the crate is empty.

#![cfg(all(target_family = "wasm", target_os = "unknown"))]

use std::cell::{Cell, RefCell};

use rail_across_server::app::{App, Settings};
use rusqlite::Connection;
use serde_json::{Value, json};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn ra_host_now() -> f64;
    fn ra_host_random(ptr: *mut u8, len: usize);
}

thread_local! {
    static APP: RefCell<Option<App>> = const { RefCell::new(None) };
    static RESULT_LEN: Cell<usize> = const { Cell::new(0) };
    static EXPORTED: Cell<u64> = const { Cell::new(0) };
    static ERROR: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn fill(buf: &mut [u8]) {
    if !buf.is_empty() {
        // SAFETY: the page writes `len` random bytes at `ptr`, inside this module's memory.
        unsafe { ra_host_random(buf.as_mut_ptr(), buf.len()) }
    }
}

fn getrandom_page(buf: &mut [u8]) -> Result<(), getrandom::Error> {
    fill(buf);
    Ok(())
}
getrandom::register_custom_getrandom!(getrandom_page);

// What SQLite (sqlite-wasm-rs) asks of its host.

/// SQLite's sleep: a page does not sleep, and there is no other writer to wait for.
#[unsafe(no_mangle)]
pub extern "C" fn rust_sqlite_wasm_host_sleep(_seconds: u64, _nanoseconds: u32) {}

/// SQLite's randomness.
///
/// # Safety
/// `buf` holds `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rust_sqlite_wasm_host_random(buf: *mut u8, len: usize) -> usize {
    // SAFETY: SQLite hands a buffer of `len` bytes.
    fill(unsafe { std::slice::from_raw_parts_mut(buf, len) });
    len
}

/// SQLite's secure randomness.
///
/// # Safety
/// `buf` holds `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rust_sqlite_wasm_host_fill_entropy(buf: *mut u8, len: usize) -> i32 {
    // SAFETY: SQLite hands a buffer of `len` bytes.
    fill(unsafe { std::slice::from_raw_parts_mut(buf, len) });
    0
}

/// SQLite's clock.
///
/// # Safety
/// `out` points at an i64.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rust_sqlite_wasm_host_epoch_timestamp_in_ms(out: *mut i64) -> i32 {
    // SAFETY: SQLite hands a place for one i64; the page's clock takes nothing.
    unsafe { *out = ra_host_now() as i64 };
    0
}

/// SQLite's local time: not offered (the server keeps its times in UTC).
#[unsafe(no_mangle)]
pub extern "C" fn rust_sqlite_wasm_host_localtime(_unix_seconds: i64, _out: *mut u8) -> i32 {
    1
}

/// Allocates `len` bytes in the module's memory.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// Frees `len` bytes at `ptr`, allocated by `alloc` or returned by an export.
///
/// # Safety
/// `ptr` and `len` must come from `alloc(len)` or from an export and `result_len`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    // SAFETY: the caller hands back a buffer of this module of that capacity.
    unsafe { drop(Vec::from_raw_parts(ptr, 0, len.max(1))) };
}

/// The length of the bytes the last export returned.
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    RESULT_LEN.with(|l| l.get())
}

fn give(bytes: Vec<u8>) -> *mut u8 {
    let len = bytes.len();
    RESULT_LEN.with(|l| l.set(len));
    let out = alloc(len);
    // SAFETY: `out` has room for `len` bytes, which do not overlap `bytes`.
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, len) };
    out
}

/// # Safety
/// `ptr` must come from `alloc(len)` and hold `len` bytes.
unsafe fn take(ptr: *mut u8, len: usize) -> Vec<u8> {
    // SAFETY: the caller wrote `len` bytes into a buffer from `alloc(len)`.
    unsafe { Vec::from_raw_parts(ptr, len, len.max(1)) }
}

/// The message of the last failed `start`.
#[unsafe(no_mangle)]
pub extern "C" fn last_error() -> *mut u8 {
    give(ERROR.with(|e| e.borrow().clone()))
}

/// The settings of the browser's local version: the local package's, without
/// terrain or OSRD's nets; its clouds lie in the origin's private file system
/// (decision 0030).
pub fn settings() -> Settings {
    Settings {
        secure_cookie: false,
        local: true,
        browser: true,
        ..Settings::default()
    }
}

/// Opens the database from `bytes` (empty: a new one) and makes the server.
pub fn open(bytes: &[u8]) -> Result<App, String> {
    let now = rail_across_server::util::now_ms();
    let iso = rail_across_server::util::iso(now);
    let mut db = Connection::open_in_memory().map_err(|e| e.to_string())?;
    if !bytes.is_empty() {
        db.deserialize_read_exact(rusqlite::MAIN_DB, bytes, bytes.len(), false)
            .map_err(|e| format!("the kept database: {e}"))?;
    }
    db.pragma_update(None, "foreign_keys", "ON").map_err(|e| e.to_string())?;
    rail_across_server::db::migrate(&db, &iso).map_err(|e| e.to_string())?;
    rail_across_server::data_migrations::run_data_migrations(&db, now).map_err(|e| e.to_string())?;
    Ok(App::new(db, settings()))
}

/// Opens the database from the `len` bytes at `ptr` (and frees them): 0, or 1 and `last_error`.
///
/// # Safety
/// `ptr` must come from `alloc(len)` and hold `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn start(ptr: *mut u8, len: usize) -> i32 {
    // SAFETY: as the caller promises.
    let bytes = unsafe { take(ptr, len) };
    match open(&bytes) {
        Ok(app) => {
            let changes = app.db.lock().unwrap().total_changes();
            EXPORTED.with(|e| e.set(changes));
            APP.with(|a| *a.borrow_mut() = Some(app));
            0
        }
        Err(e) => {
            ERROR.with(|m| *m.borrow_mut() = e.into_bytes());
            1
        }
    }
}

fn u32_at(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize)
}

/// One request in the framing `call` takes, answered in its framing.
pub fn answer(app: &App, request: &[u8]) -> Vec<u8> {
    let parsed = u32_at(request, 0).and_then(|n| {
        let head: Value = serde_json::from_slice(request.get(4..4 + n)?).ok()?;
        Some((head, &request[4 + n..]))
    });
    let (status, headers, body) = match parsed {
        Some((head, body)) => {
            let s = |k: &str| head.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            let headers = head
                .get("headers")
                .and_then(Value::as_array)
                .map(|hs| {
                    hs.iter()
                        .filter_map(|h| Some((h.get(0)?.as_str()?.to_string(), h.get(1)?.as_str()?.to_string())))
                        .collect()
                })
                .unwrap_or_default();
            app.call(&s("method"), &s("url"), headers, body.to_vec())
        }
        None => (400, vec![], br#"{"error":"bad_request"}"#.to_vec()),
    };
    let head = serde_json::to_vec(&json!(headers.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>())).unwrap_or_default();
    let mut out = Vec::with_capacity(8 + head.len() + body.len());
    out.extend_from_slice(&(status as u32).to_le_bytes());
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(&head);
    out.extend_from_slice(&body);
    out
}

/// One request of `len` bytes at `ptr` (freed); returns the answer's bytes.
///
/// # Safety
/// `ptr` must come from `alloc(len)` and hold `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> *mut u8 {
    // SAFETY: as the caller promises.
    let request = unsafe { take(ptr, len) };
    let out = APP.with(|a| match a.borrow().as_ref() {
        Some(app) => answer(app, &request),
        None => {
            let mut out = 503u32.to_le_bytes().to_vec();
            out.extend_from_slice(&2u32.to_le_bytes());
            out.extend_from_slice(b"[]");
            out.extend_from_slice(br#"{"error":"not_started"}"#);
            out
        }
    });
    give(out)
}

/// 1 where the database changed since the last `export` (or `start`).
#[unsafe(no_mangle)]
pub extern "C" fn changed() -> i32 {
    APP.with(|a| {
        a.borrow()
            .as_ref()
            .is_some_and(|app| app.db.lock().unwrap().total_changes() != EXPORTED.with(Cell::get)) as i32
    })
}

/// The database as the bytes of one file.
#[unsafe(no_mangle)]
pub extern "C" fn export() -> *mut u8 {
    let bytes = APP.with(|a| {
        let app = a.borrow();
        let Some(app) = app.as_ref() else { return Vec::new() };
        let mut db = app.db.lock().unwrap();
        let changes = db.total_changes();
        let bytes = db.serialize(rusqlite::MAIN_DB).map(|d| d.to_vec()).unwrap_or_default();
        EXPORTED.with(|e| e.set(changes));
        bytes
    });
    give(bytes)
}
