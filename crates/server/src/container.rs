// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The container `.railacross` with the project's point clouds (`container.js`
//! of the core writes it without): `mimetype` first, stored, without an extra
//! field; `project.json` as the browser made it; each cloud's files under
//! `clouds/<id>/`, stored as they are — the export file as LAZ, or, saved
//! compressed when it was uploaded, as Draco parts —; and `clouds.json`, which says what each
//! cloud is and where its files lie. A reader that knows only `project.json`
//! reads the project and leaves the rest.

use std::fs;
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::clouds::Storage;
use crate::clouds::store::{Cloud, CloudStore, Transform};
use crate::util::{iso, now_ms};

pub const CONTAINER_TYPE: &str = "application/vnd.rail-across+zip";
pub const CLOUDS_ENTRY: &str = "clouds.json";
pub const CLOUDS_FORMAT: &str = "rail-across-clouds";
pub const CLOUDS_VERSION: &str = "1.0";
/// Above this an entry needs ZIP64's sizes.
const ZIP64_FROM: u64 = 0xFFFF_FFFF;

/// How a cloud's export file is kept, as its `export` says: 'laz' (also for
/// clouds prepared before there was a choice) or 'draco'.
pub fn export_encoding(export: &Value) -> &str {
    if export["encoding"].as_str() == Some("draco") { "draco" } else { "laz" }
}

fn stored(bytes: u64) -> SimpleFileOptions {
    SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(bytes >= ZIP64_FROM)
}

/// A cloud's entry in `clouds.json`, its files apart.
fn cloud_entry(c: &Cloud, transform: Option<&Transform>) -> Value {
    let export: Value = serde_json::from_str(&c.export).unwrap_or(Value::Null);
    json!({
        "id": c.id, "name": c.name, "crs": c.crs, "heightEpsg": c.height_epsg, "rgb": c.rgb,
        "points": export["points"], "voxel": export["voxel"],
        "source": { "name": c.file_name, "format": c.format, "size": c.file_size },
        "transform": transform.map(|t| {
            let params: Value = serde_json::from_str(&t.params).unwrap_or(json!({}));
            json!({ "matrix": serde_json::from_str::<Value>(&t.matrix).unwrap_or(Value::Null), "crs": params["crs"] })
        }),
    })
}

/// Copy `length` bytes of `file` from where it stands into the zip entry begun,
/// telling `copied` after each MiB.
fn copy_into(file: &mut fs::File, length: u64, zip: &mut impl Write, copied: &mut dyn FnMut(u64)) -> Result<(), String> {
    let mut buf = vec![0u8; 1 << 20];
    let mut left = length;
    while left > 0 {
        let want = buf.len().min(left as usize);
        file.read_exact(&mut buf[..want]).map_err(|e| e.to_string())?;
        zip.write_all(&buf[..want]).map_err(|e| e.to_string())?;
        left -= want as u64;
        copied(want as u64);
    }
    Ok(())
}

/// Write the container to `path`: the project's file (`project_json`, the
/// text of a file rail-across-1.0) and `clouds`, each with the transformation
/// in force and its export file as it is kept — LAZ, or the Draco parts it was
/// saved compressed as; `progress` hears the share done (0–1). Returns what
/// `clouds.json` says.
pub fn write_container(
    path: &Path,
    project_json: &str,
    clouds: &[(Cloud, Option<Transform>)],
    storage: &Storage,
    progress: &mut dyn FnMut(f64),
) -> Result<Value, String> {
    let e = |e: &dyn std::fmt::Display| e.to_string();
    let exports: Vec<Value> = clouds.iter().map(|(c, _)| serde_json::from_str(&c.export).unwrap_or(Value::Null)).collect();
    let files: Vec<PathBuf> = clouds
        .iter()
        .zip(&exports)
        .map(|((c, _), x)| match export_encoding(x) {
            "draco" => storage.export_draco(&c.project_id, &c.id),
            _ => storage.export(&c.project_id, &c.id),
        })
        .collect::<Result<_, _>>()
        .map_err(|x| x.error)?;
    let sizes: Vec<u64> = files
        .iter()
        .map(|x| fs::metadata(x).map(|m| m.len()).map_err(|x| e(&x)))
        .collect::<Result<_, _>>()?;
    let total = sizes.iter().sum::<u64>().max(1) as f64;
    let mut done = 0u64;
    let mut zip = ZipWriter::new(BufWriter::new(fs::File::create(path).map_err(|x| e(&x))?));
    zip.start_file("mimetype", stored(0)).map_err(|x| e(&x))?;
    zip.write_all(CONTAINER_TYPE.as_bytes()).map_err(|x| e(&x))?;
    let deflated = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(9));
    zip.start_file("project.json", deflated).map_err(|x| e(&x))?;
    zip.write_all(project_json.as_bytes()).map_err(|x| e(&x))?;
    progress(0.0);

    let mut entries = Vec::new();
    for ((((c, transform), export), file), &bytes) in clouds.iter().zip(&exports).zip(&files).zip(&sizes) {
        let mut entry = cloud_entry(c, transform.as_ref());
        let mut source = fs::File::open(file).map_err(|x| e(&x))?;
        let mut tell = |n: u64| {
            done += n;
            progress(done as f64 / total);
        };
        if export_encoding(export) == "draco" {
            let parts = export["parts"].as_array().cloned().unwrap_or_default();
            let lengths: Vec<u64> = parts.iter().filter_map(|p| p["bytes"].as_u64()).collect();
            if lengths.len() != parts.len() || lengths.iter().sum::<u64>() != bytes {
                return Err(format!("the Draco parts of cloud {} do not make up its export file", c.id));
            }
            let mut listed = Vec::new();
            for (k, (part, length)) in parts.iter().zip(lengths).enumerate() {
                let name = format!("clouds/{}/part-{:04}.drc", c.id, k + 1);
                zip.start_file(&*name, stored(length)).map_err(|x| e(&x))?;
                copy_into(&mut source, length, &mut zip, &mut tell)?;
                listed.push(json!({ "path": name, "bytes": length, "points": part["points"] }));
            }
            entry["encoding"] = json!("draco");
            entry["files"] = json!(listed);
            entry["draco"] = export["draco"].clone();
        } else {
            let name = format!("clouds/{}/cloud.laz", c.id);
            zip.start_file(&*name, stored(bytes)).map_err(|x| e(&x))?;
            copy_into(&mut source, bytes, &mut zip, &mut tell)?;
            entry["encoding"] = json!("laz");
            entry["files"] = json!([{ "path": name, "bytes": bytes, "points": entry["points"] }]);
        }
        entries.push(entry);
    }
    let clouds_json = json!({ "format": CLOUDS_FORMAT, "version": CLOUDS_VERSION, "clouds": entries });
    zip.start_file(CLOUDS_ENTRY, deflated).map_err(|x| e(&x))?;
    zip.write_all(rail_across_js::stringify(&clouds_json).as_bytes()).map_err(|x| e(&x))?;
    let mut out = zip.finish().map_err(|x| e(&x))?;
    out.flush().map_err(|x| e(&x))?;
    out.get_ref().sync_all().map_err(|x| e(&x))?;
    progress(1.0);
    Ok(clouds_json)
}

// ── the queue ────────────────────────────────────────────────────────────────
// A container is made by the service rail-across-cloudjobs, beside the long
// runs: the request only asks for it (`project_container`), the browser asks
// how far it is and fetches it once it is ready.

/// How long a made container waits to be fetched; its row goes with it.
pub const KEEP: Duration = Duration::from_secs(24 * 3600);
/// How often the progress is written at most.
const PROGRESS_EVERY: Duration = Duration::from_secs(1);

/// A container asked for, as its row says.
#[derive(Clone, Debug)]
pub struct ContainerJob {
    pub id: String,
    pub project_id: String,
    pub status: String,
    pub encoding: String,
    pub clouds: String,
    pub progress: Option<f64>,
    pub bytes: Option<i64>,
    pub error: Option<String>,
    pub created_at: String,
}

impl ContainerJob {
    fn from_row(r: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(ContainerJob {
            id: r.get("id")?,
            project_id: r.get("project_id")?,
            status: r.get("status")?,
            encoding: r.get("encoding")?,
            clouds: r.get("clouds")?,
            progress: r.get("progress")?,
            bytes: r.get("bytes")?,
            error: r.get("error")?,
            created_at: r.get("created_at")?,
        })
    }

    pub fn to_json(&self) -> Value {
        let clouds: Value = serde_json::from_str(&self.clouds).unwrap_or(json!([]));
        json!({
            "id": self.id, "status": self.status, "encoding": self.encoding,
            "clouds": clouds.as_array().map_or(0, Vec::len), "progress": self.progress,
            "bytes": self.bytes, "error": self.error, "createdAt": self.created_at,
        })
    }
}

/// Where a made container lies, and where it is written until it is whole.
pub fn container_path(storage: &Storage, project: &str, id: &str) -> PathBuf {
    storage.containers().join(format!("{project}-{id}.railacross"))
}
fn part_path(storage: &Storage, project: &str, id: &str) -> PathBuf {
    storage.containers().join(format!("{project}-{id}.railacross.part"))
}

pub struct ContainerStore<'a> {
    db: &'a Connection,
    now: i64,
}

impl<'a> ContainerStore<'a> {
    pub fn new(db: &'a Connection, now: i64) -> Self {
        ContainerStore { db, now }
    }

    /// `encoding`: 'draco' where every cloud goes so, else 'laz' (014, 015).
    pub fn create(&self, id: &str, project: &str, encoding: &str, file: &str, clouds: &[String], user: i64) -> rusqlite::Result<()> {
        self.db.execute(
            "INSERT INTO project_container (id, project_id, status, encoding, file, clouds, created_by, created_at) VALUES (?, ?, 'queued', ?, ?, ?, ?, ?)",
            params![id, project, encoding, file, rail_across_js::stringify(&json!(clouds)), user, iso(self.now)],
        )?;
        Ok(())
    }

    pub fn get(&self, project: &str, id: &str) -> rusqlite::Result<Option<ContainerJob>> {
        self.db
            .query_row(
                "SELECT * FROM project_container WHERE id = ? AND project_id = ?",
                params![id, project],
                ContainerJob::from_row,
            )
            .optional()
    }

    /// The oldest container asked for, now being made: its row and the file it is to hold.
    pub fn claim(&self) -> rusqlite::Result<Option<(ContainerJob, String)>> {
        self.db.execute_batch("BEGIN IMMEDIATE")?;
        let r = (|| {
            let id: Option<String> = self
                .db
                .query_row(
                    "SELECT id FROM project_container WHERE status = 'queued' ORDER BY created_at, id LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(id) = id else { return Ok(None) };
            self.db.execute(
                "UPDATE project_container SET status = 'running', started_at = ?, progress = 0 WHERE id = ?",
                params![iso(self.now), id],
            )?;
            self.db
                .query_row("SELECT *, file AS text FROM project_container WHERE id = ?", [&id], |r| {
                    Ok((ContainerJob::from_row(r)?, r.get("text")?))
                })
                .optional()
        })();
        self.db.execute_batch(if r.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        r
    }

    pub fn set_progress(&self, id: &str, progress: f64) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE project_container SET progress = ? WHERE id = ? AND status = 'running'",
            params![progress, id],
        )?;
        Ok(())
    }

    /// Made: its size and the clouds it carries; the file it holds is not kept twice.
    pub fn ready(&self, id: &str, bytes: u64, clouds: &[String]) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE project_container SET status = 'ready', progress = 1, bytes = ?, clouds = ?, file = '', finished_at = ? WHERE id = ?",
            params![bytes as i64, rail_across_js::stringify(&json!(clouds)), iso(self.now), id],
        )?;
        Ok(())
    }

    pub fn fail(&self, id: &str, error: &str) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE project_container SET status = 'failed', error = ?, file = '', finished_at = ? WHERE id = ?",
            params![error, iso(self.now), id],
        )?;
        Ok(())
    }

    /// What a start of the jobs does first: containers being made begin again.
    pub fn requeue_running(&self) -> rusqlite::Result<usize> {
        self.db
            .execute("UPDATE project_container SET status = 'queued', progress = NULL WHERE status = 'running'", [])
    }

    /// Containers asked for longer ago than they are kept, rows and files.
    pub fn prune(&self, storage: &Storage) -> rusqlite::Result<usize> {
        let before = iso(self.now - KEEP.as_millis() as i64);
        let old: Vec<(String, String)> = self
            .db
            .prepare("SELECT project_id, id FROM project_container WHERE created_at < ?")?
            .query_map([&before], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (project, id) in &old {
            let _ = fs::remove_file(container_path(storage, project, id));
            let _ = fs::remove_file(part_path(storage, project, id));
        }
        self.db.execute("DELETE FROM project_container WHERE created_at < ?", [&before])?;
        Ok(old.len())
    }
}

/// One container from the queue, if one is asked for: made of the clouds asked
/// that are still ready, written beside and put in place once whole.
pub fn take_container(db: &Connection, storage: &Storage, log: &dyn Fn(&str)) -> bool {
    let store = || ContainerStore::new(db, now_ms());
    let Ok(Some((job, file))) = store().claim() else { return false };
    let started = Instant::now();
    let part = part_path(storage, &job.project_id, &job.id);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Vec<String>, String> {
        let asked: Vec<String> = serde_json::from_str(&job.clouds).unwrap_or_default();
        let cs = CloudStore::new(db, now_ms());
        let mut active = cs.active_transforms(&job.project_id).map_err(|e| e.to_string())?;
        let clouds: Vec<(Cloud, Option<Transform>)> = cs
            .list(&job.project_id)
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|c| asked.contains(&c.id) && c.status == "ready" && !c.export.is_empty())
            .map(|c| {
                let t = active.remove(&c.id);
                (c, t)
            })
            .collect();
        fs::create_dir_all(storage.containers()).map_err(|e| e.to_string())?;
        let mut last = Instant::now();
        write_container(&part, &file, &clouds, storage, &mut |p| {
            if last.elapsed() >= PROGRESS_EVERY {
                last = Instant::now();
                let _ = store().set_progress(&job.id, p);
            }
        })?;
        fs::rename(&part, container_path(storage, &job.project_id, &job.id)).map_err(|e| e.to_string())?;
        Ok(clouds.into_iter().map(|(c, _)| c.id).collect())
    }))
    .unwrap_or_else(|_| Err("the job crashed".into()));
    match r {
        Ok(ids) => {
            let bytes = fs::metadata(container_path(storage, &job.project_id, &job.id)).map_or(0, |m| m.len());
            let _ = store().ready(&job.id, bytes, &ids);
            log(&format!(
                "container {} ({}, {} clouds) of project {}: {bytes} bytes in {:.0} s",
                job.id,
                job.encoding,
                ids.len(),
                job.project_id,
                started.elapsed().as_secs_f64()
            ));
        }
        Err(e) => {
            let _ = fs::remove_file(&part);
            let _ = store().fail(&job.id, &e);
            log(&format!("container {} of project {} failed: {e}", job.id, job.project_id));
        }
    }
    true
}
