// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The jobs over the clouds (`jobs.js`, `prepare.js`, `runs.js`): preparing an
//! uploaded cloud into its five levels and its export file (the points thinned
//! to 5 mm voxels, as LAZ, for a `.railacross` container), and the long runs (clearance scan,
//! rail trace) — as threads, two of each at once, each opening the database
//! for itself; a job that panics fails alone.

use std::fs;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rail_across_pointcloud::crs::Transform;
use rail_across_pointcloud::draco::{DRACO_PART_POINTS, DracoLayout, decode_part, encode_cloud};
use rail_across_pointcloud::export::{ExportSummary, ExportWriter, PointSink};
use rail_across_pointcloud::import::{CloudMeta, Header, IDLE_POINTS, Writer, import_levels_with, index_document, read_cloud_header, ready_summary};
use rail_across_pointcloud::section::Cloud as SectionCloud;
use rail_across_pointcloud::source::{FileSource, TileFile};
use rusqlite::Connection;
use serde_json::{Value, json};

use super::Storage;
use super::store::{CloudStore, RunStore};

const PROGRESS_EVERY: Duration = Duration::from_secs(2);
const RUN_PROGRESS_EVERY: Duration = Duration::from_secs(1);
const RUN_LEVEL: usize = 1;

use crate::util::now_ms;

/// The database a job opens for itself.
pub fn open(db: &str) -> Result<Connection, String> {
    crate::db::open_database(db, &crate::util::iso(now_ms())).map_err(|e| e.to_string())
}

struct FileWriter {
    out: BufWriter<fs::File>,
    at: u64,
}

impl Writer for FileWriter {
    fn append(&mut self, bytes: &[u8]) -> rail_across_pointcloud::Result<u64> {
        let o = self.at;
        self.out.write_all(bytes)?;
        self.at += bytes.len() as u64;
        Ok(o)
    }
}

fn part(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.part", path.display()))
}

/// The preparation of one uploaded cloud (`prepareCloud`).
pub fn prepare_cloud(db: &Connection, storage: &Storage, cloud_id: &str, log: &dyn Fn(&str)) -> Result<(), String> {
    let cs = || CloudStore::new(db, now_ms());
    let c = cs().get(cloud_id).map_err(|e| e.to_string())?.ok_or("cloud gone")?;
    let raw = storage.raw(&c.project_id, &c.id).map_err(|e| e.error)?;
    if !raw.exists() {
        return Err("the uploaded file is gone".into());
    }
    cs().set_status(&c.id, "processing", Some(0.0), None).map_err(|e| e.to_string())?;
    let mut info: Value = serde_json::from_str(&c.import_info).unwrap_or(json!({}));
    // A container's compressed cloud comes as Draco parts: made a LAZ file of
    // every point first, which takes the uploaded file's place and is
    // prepared as any delivery is — and again so, should it be retried.
    if info.get("draco").is_some() {
        let converted = part(&raw.with_extension("laz"));
        if let Err(e) = convert_draco(&raw, &info, &converted).and_then(|()| fs::rename(&converted, &raw).map_err(|e| e.to_string())) {
            let _ = fs::remove_file(&converted);
            return Err(e);
        }
        let o = info.as_object_mut().unwrap();
        o.remove("draco");
        o.remove("parts");
        o.insert("from".into(), json!("draco"));
        cs().set_import_info(&c.id, &info).map_err(|e| e.to_string())?;
    }
    let source = FileSource::open(&raw).map_err(|e| e.message())?;
    let tiles: Vec<PathBuf> = (0..5).map(|l| storage.tiles(&c.project_id, &c.id, l).unwrap()).collect();
    let export_path = storage.export(&c.project_id, &c.id).map_err(|e| e.error)?;
    let export_drc = storage.export_draco(&c.project_id, &c.id).map_err(|e| e.error)?;
    let cleanup = || {
        for t in tiles.iter().chain([&export_path, &export_drc]) {
            let _ = fs::remove_file(part(t));
        }
        if cs().get(&c.id).ok().flatten().is_none() {
            storage.remove(&c.project_id, &c.id);
        }
    };
    let run = || -> Result<(), String> {
        let header = read_cloud_header(&source).map_err(|e| e.message())?;
        let mut writers: Vec<FileWriter> = tiles
            .iter()
            .map(|t| {
                Ok(FileWriter {
                    out: BufWriter::new(fs::File::create(part(t))?),
                    at: 0,
                })
            })
            .collect::<std::io::Result<_>>()
            .map_err(|e| e.to_string())?;
        let started = Instant::now();
        let mut last = Instant::now() - PROGRESS_EVERY;
        let gone = std::cell::Cell::new(false);
        let mut on_progress = |p: rail_across_pointcloud::import::ImportProgress| {
            if last.elapsed() < PROGRESS_EVERY {
                return;
            }
            last = Instant::now();
            if cs().get(&c.id).ok().flatten().is_none() {
                gone.set(true);
                return;
            }
            let share = if p.read.total_bytes > 0.0 { p.read.bytes / p.read.total_bytes } else { 0.0 };
            let _ = cs().set_progress(&c.id, share);
        };
        let aborted = || gone.get();
        let levels = [0usize, 1, 2, 3, 4];
        // The export file is written in the same pass; where it cannot be, the
        // cloud is prepared without one and the log says why.
        let voxel = (c.export_voxel > 0.0).then_some(c.export_voxel);
        // Thinned in the browser before it was sent, or a container's cloud:
        // the file uploaded is the export file already and is kept as it is.
        let as_export = info.get("asExport").and_then(Value::as_bool) == Some(true) && matches!(header, Header::Las(_));
        let mut export = if as_export {
            None
        } else {
            match open_export(&source, &header, &part(&export_path), voxel) {
                Ok(w) => Some(w),
                Err(e) => {
                    log(&format!("cloud {}: no export file: {e}", c.id));
                    None
                }
            }
        };
        let bodies = {
            let refs: Vec<&mut dyn Writer> = writers.iter_mut().map(|w| w as &mut dyn Writer).collect();
            let sink = export.as_mut().map(|w| w as &mut dyn PointSink);
            import_levels_with(&source, &header, None, refs, &levels, None, Some(&mut on_progress), Some(&aborted), sink).map_err(|e| e.message())?
        };
        if gone.get() || cs().get(&c.id).ok().flatten().is_none() {
            return Err("aborted".into());
        }
        for w in writers.iter_mut() {
            w.out.flush().map_err(|e| e.to_string())?;
            w.out.get_ref().sync_all().map_err(|e| e.to_string())?;
        }
        drop(writers);
        let export = if as_export {
            keep_as_export(&raw, &export_path, c.keep_raw, &header, voxel)
                .map_err(|e| log(&format!("cloud {}: the file uploaded not kept as its export file: {e}", c.id)))
                .ok()
        } else {
            export.map(|w| finish_export(w, &export_path)).and_then(|r| {
                r.map_err(|e| {
                    let _ = fs::remove_file(part(&export_path));
                    log(&format!("cloud {}: no export file: {e}", c.id));
                })
                .ok()
            })
        };
        let meta = CloudMeta {
            id: c.id.clone(),
            name: c.name.clone(),
            crs: c.crs,
            height_epsg: c.height_epsg,
            created_at: c.created_at.clone(),
            file_name: c.file_name.clone(),
            file_size: c.file_size,
            format: c.format.clone(),
        };
        let mut indexes = Vec::new();
        for (level, body) in bodies {
            let t = &tiles[level];
            fs::rename(part(t), t).map_err(|e| e.to_string())?;
            let index = index_document(&body, &header, &meta);
            fs::write(
                storage.index(&c.project_id, &c.id, level).map_err(|e| e.error)?,
                rail_across_js::stringify(&index),
            )
            .map_err(|e| e.to_string())?;
            indexes.push((level, index));
        }
        let ready = ready_summary(&indexes);
        let mut bytes = ready["bytes"].as_i64().unwrap_or(0);
        // What the export file is, as the API and the container read it; saved
        // compressed, the LAZ file is made Draco parts and goes.
        let export_json = export.as_ref().map(|x| {
            let mut v = json!({ "points": x.points, "bytes": x.bytes, "voxel": x.voxel, "pointFormat": x.point_format, "encoding": "laz" });
            if c.export_encoding == "draco" {
                let drc = storage.export_draco(&c.project_id, &c.id).map_err(|e| e.error);
                match drc.and_then(|drc| compress_export(&export_path, &drc)) {
                    Ok(d) => {
                        let _ = fs::remove_file(&export_path);
                        v["bytes"] = d["bytes"].clone();
                        v["encoding"] = json!("draco");
                        v["parts"] = d["parts"].clone();
                        v["draco"] = d["draco"].clone();
                    }
                    // Not compressed, the LAZ file stays the export file.
                    Err(e) => log(&format!("cloud {}: export file not compressed: {e}", c.id)),
                }
            }
            v
        });
        if let Some(x) = &export_json {
            bytes += x["bytes"].as_i64().unwrap_or(0);
        }
        cs().set_ready(
            &c.id,
            ready["points"].as_i64().unwrap_or(0),
            bytes,
            ready["rgb"].as_bool().unwrap_or(false),
            &ready["bounds"],
            &ready["levels"],
            &export_json.unwrap_or(Value::Null),
        )
        .map_err(|e| e.to_string())?;
        // The transformation in force where the cloud was saved, in force here too.
        if let (Some(matrix), Some(crs)) = (info["transform"].get("matrix"), info["transform"].get("crs")) {
            cs().add_transform(&c.id, matrix, &json!({ "crs": crs }), &json!([]), &json!({}), None, c.created_by)
                .map_err(|e| e.to_string())?;
        }
        log(&format!(
            "cloud {}: {} points in {:.0} s, {bytes} bytes of tiles",
            c.id,
            header.point_count(),
            started.elapsed().as_secs_f64()
        ));
        if !c.keep_raw {
            let _ = fs::remove_file(&raw);
        }
        Ok(())
    };
    let r = run();
    if r.is_err() {
        cleanup();
    }
    r
}

/// The Draco parts of a container's cloud (`raw`, back to back as
/// `info.parts` says, laid out as `info.draco`) as a LAZ file of every point.
fn convert_draco(raw: &Path, info: &Value, out: &Path) -> Result<(), String> {
    let layout = DracoLayout::from_json(&info["draco"]).ok_or("the cloud's Draco layout is missing")?;
    let parts: Vec<u64> = info["parts"]
        .as_array()
        .map(|p| p.iter().filter_map(Value::as_u64).collect())
        .unwrap_or_default();
    let source = FileSource::open(raw).map_err(|e| e.message())?;
    if parts.iter().sum::<u64>() != rail_across_pointcloud::source::Source::size(&source) {
        return Err("the Draco parts do not make up the uploaded file".into());
    }
    let out_file = BufWriter::new(fs::File::create(out).map_err(|e| e.to_string())?);
    let mut writer = ExportWriter::points(layout.rgb, out_file, None, IDLE_POINTS).map_err(|e| e.message())?;
    let mut at = 0u64;
    for len in parts {
        let bytes = rail_across_pointcloud::source::Source::read(&source, at, len as usize).map_err(|e| e.message())?;
        let batch = decode_part(&bytes, &layout).map_err(|e| e.message())?;
        for k in 0..batch.count {
            writer.add(&batch, k, batch.x[k], batch.y[k], batch.z[k]);
        }
        writer.batch_done();
        at += len;
    }
    writer.finish().map_err(|e| e.message())?;
    fs::File::open(out).and_then(|f| f.sync_all()).map_err(|e| e.to_string())
}

/// The export file's writer, into `path`, thinned to `voxel` (None: every point).
fn open_export(source: &FileSource, header: &Header, path: &Path, voxel: Option<f64>) -> Result<ExportWriter<'static, BufWriter<fs::File>>, String> {
    let out = BufWriter::new(fs::File::create(path).map_err(|e| e.to_string())?);
    match header {
        Header::Las(h) => ExportWriter::las(source, h, out, voxel, IDLE_POINTS),
        Header::E57(h) => ExportWriter::e57(h.rgb, out, voxel, IDLE_POINTS),
    }
    .map_err(|e| e.message())
}

/// The file uploaded made the export file as it is — moved, or copied where
/// the raw file is kept as well —, with what its header says.
fn keep_as_export(raw: &Path, export: &Path, keep_raw: bool, header: &Header, voxel: Option<f64>) -> Result<ExportSummary, String> {
    let Header::Las(h) = header else { return Err("not a LAS/LAZ file".into()) };
    if keep_raw {
        fs::copy(raw, part(export)).map_err(|e| e.to_string())?;
        fs::rename(part(export), export).map_err(|e| e.to_string())?;
    } else {
        fs::rename(raw, export).map_err(|e| e.to_string())?;
    }
    let bytes = fs::metadata(export).map_err(|e| e.to_string())?.len();
    Ok(ExportSummary {
        points: h.point_count,
        bytes,
        voxel,
        point_format: h.point_format,
    })
}

/// The export file closed, synced and put in its place.
fn finish_export(writer: ExportWriter<'static, BufWriter<fs::File>>, path: &Path) -> Result<ExportSummary, String> {
    let summary = writer.finish().map_err(|e| e.message())?;
    fs::File::open(part(path)).and_then(|f| f.sync_all()).map_err(|e| e.to_string())?;
    fs::rename(part(path), path).map_err(|e| e.to_string())?;
    Ok(summary)
}

/// The export file `laz` as Draco parts back to back in `drc` (written beside,
/// put in place once whole): `{ bytes, parts: [{ bytes, points }], draco }`.
fn compress_export(laz: &Path, drc: &Path) -> Result<Value, String> {
    let source = FileSource::open(laz).map_err(|e| e.message())?;
    let header = rail_across_pointcloud::las::read_las_header(&source).map_err(|e| e.message())?;
    let mut out = BufWriter::new(fs::File::create(part(drc)).map_err(|e| e.to_string())?);
    let mut parts = Vec::new();
    let r = encode_cloud(
        &source,
        &header,
        DRACO_PART_POINTS,
        &mut |p| {
            out.write_all(&p.bytes).map_err(|e| rail_across_pointcloud::Error::msg(e.to_string()))?;
            parts.push(json!({ "bytes": p.bytes.len(), "points": p.points }));
            Ok(())
        },
        &mut |_| {},
    )
    .map_err(|e| e.message())
    .and_then(|layout| {
        out.flush().map_err(|e| e.to_string())?;
        out.get_ref().sync_all().map_err(|e| e.to_string())?;
        Ok(layout)
    });
    drop(out);
    let layout = match r {
        Ok(l) => l,
        Err(e) => {
            let _ = fs::remove_file(part(drc));
            return Err(e);
        }
    };
    fs::rename(part(drc), drc).map_err(|e| e.to_string())?;
    let bytes: u64 = parts.iter().filter_map(|p| p["bytes"].as_u64()).sum();
    Ok(json!({ "bytes": bytes, "parts": parts, "draco": layout.to_json() }))
}

/// The clouds a run reads (`runClouds`).
fn run_clouds(db: &Connection, storage: &Storage, run: &Value) -> Result<Vec<SectionCloud>, String> {
    let cs = CloudStore::new(db, now_ms());
    let ids: Vec<String> = serde_json::from_str(run["clouds"].as_str().unwrap_or("[]")).unwrap_or_default();
    let mut out = Vec::new();
    for id in ids {
        let Some(c) = cs.get(&id).map_err(|e| e.to_string())? else { continue };
        if Some(c.project_id.as_str()) != run["project_id"].as_str() || c.status != "ready" {
            continue;
        }
        let index = storage.index(&c.project_id, &c.id, RUN_LEVEL).map_err(|e| e.error)?;
        if !index.exists() {
            continue;
        }
        let t = cs.active_transform(&c.id).map_err(|e| e.to_string())?;
        let transform = t.and_then(|t| {
            let m: Vec<f64> = serde_json::from_str(&t.matrix).ok()?;
            let p: Value = serde_json::from_str(&t.params).ok()?;
            Some(Transform {
                matrix: std::array::from_fn(|i| m.get(i).copied().unwrap_or(f64::NAN)),
                crs: p["crs"].as_i64()?,
            })
        });
        if c.crs.is_none() && transform.is_none() {
            continue;
        }
        let body: Value = serde_json::from_slice(&fs::read(&index).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let source = Arc::new(TileFile(
            FileSource::open(storage.tiles(&c.project_id, &c.id, RUN_LEVEL).map_err(|e| e.error)?).map_err(|e| e.message())?,
        ));
        out.push(SectionCloud::from_index(&c.id, Some(RUN_LEVEL as i64), &body, c.crs, transform, source));
    }
    if out.is_empty() {
        return Err("none of the clouds is there any more".into());
    }
    Ok(out)
}

/// One long run (`executeRun`): Ok(true) done, Ok(false) cancelled.
pub fn execute_run(db: &Connection, storage: &Storage, run: &Value, log: &dyn Fn(&str)) -> Result<bool, String> {
    let id = run["id"].as_i64().unwrap_or(0);
    let params: Value = serde_json::from_str(run["params"].as_str().unwrap_or("{}")).map_err(|e| e.to_string())?;
    let clouds = run_clouds(db, storage, run)?;
    let cancelled = AtomicBool::new(false);
    let mut last = Instant::now() - RUN_PROGRESS_EVERY;
    let mut on_progress = |share: f64| {
        if last.elapsed() < RUN_PROGRESS_EVERY {
            return;
        }
        last = Instant::now();
        let rs = RunStore::new(db, now_ms());
        if rs.get(id).ok().flatten().is_none_or(|r| r["status"] != "running") {
            cancelled.store(true, Ordering::Relaxed);
            return;
        }
        let _ = rs.set_progress(id, share);
    };
    let aborted = || cancelled.load(Ordering::Relaxed);
    let started = Instant::now();
    let list = |k: &str| params.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    let result = match run["kind"].as_str() {
        Some("clearance") => {
            let track = &params["track"];
            let tracks = match params.get("tracks").and_then(Value::as_array) {
                Some(t) => t.clone(),
                None => vec![track.clone()],
            };
            let areas: Vec<_> = list("areas").iter().map(rail_across_pointcloud::clearance::ring_of).collect();
            rail_across_pointcloud::clearance::scan_clearance(
                &clouds,
                track,
                &rail_across_pointcloud::clearance::ring_of(&params["ring"]),
                &areas,
                params.get("from").and_then(Value::as_f64).unwrap_or(0.0),
                params.get("to").and_then(Value::as_f64),
                &tracks,
                &list("switches"),
                None,
                &mut on_progress,
                &aborted,
            )
        }
        Some("trace") => {
            let g = &params["guide"];
            let guide = match g["kind"].as_str() {
                Some("track") => rail_across_pointcloud::rail_trace::Guide::track(&g["track"]),
                Some("line") => {
                    let v: Vec<[f64; 2]> = g["vertices"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|p| [p[0].as_f64().unwrap_or(f64::NAN), p[1].as_f64().unwrap_or(f64::NAN)])
                        .collect();
                    rail_across_pointcloud::rail_trace::Guide::line(&v, g["epsg"].clone())
                }
                _ => return Err("unknown guide".into()),
            };
            let rail = params["rail"].as_str().map(str::to_string);
            let mut detect = |origin: (f64, f64), bearing: f64, epsg: &Value, around: f64, window: f64| {
                rail_across_pointcloud::rail_trace::detect_in_clouds(
                    &clouds,
                    origin,
                    bearing,
                    rail_across_js::js_number(Some(epsg)) as i64,
                    around,
                    window,
                    rail.as_deref(),
                )
            };
            rail_across_pointcloud::rail_trace::trace_track(&guide, None, &mut detect, &mut on_progress, &aborted)
        }
        other => return Err(format!("unknown run {}", other.unwrap_or("undefined"))),
    };
    let result = match result {
        Ok(r) => r,
        Err(rail_across_pointcloud::Error::Aborted) => return Ok(false),
        Err(e) => return Err(e.message()),
    };
    let rs = RunStore::new(db, now_ms());
    if !rs.done(id, &result).map_err(|e| e.to_string())? {
        return Ok(false);
    }
    log(&format!(
        "run {id} ({}) done in {:.0} s",
        run["kind"].as_str().unwrap_or(""),
        started.elapsed().as_secs_f64()
    ));
    Ok(true)
}

/// The queues — preparations, and long runs with the containers asked for,
/// (`jobs`, `runs`) threads of each — over `db`, until `stop`.
pub fn run_queues(db_path: String, storage: Storage, parallel: (usize, usize), stop: Arc<AtomicBool>, log: Arc<dyn Fn(&str) + Send + Sync>) {
    if let Ok(db) = open(&db_path) {
        let _ = CloudStore::new(&db, now_ms()).requeue_running();
        let rs = RunStore::new(&db, now_ms());
        let _ = rs.requeue_running();
        let _ = rs.prune();
        let containers = crate::container::ContainerStore::new(&db, now_ms());
        let _ = containers.requeue_running();
        let _ = containers.prune(&storage);
    }
    let workers: Vec<std::thread::JoinHandle<()>> = (0..parallel.0 + parallel.1)
        .map(|k| {
            let (db_path, storage, stop, log) = (db_path.clone(), storage.clone(), stop.clone(), log.clone());
            std::thread::spawn(move || {
                let runs = k >= parallel.0;
                let Ok(db) = open(&db_path) else { return };
                while !stop.load(Ordering::Relaxed) {
                    // The long runs' threads make the containers asked for too.
                    let worked = if runs {
                        take_run(&db, &storage, &*log) || crate::container::take_container(&db, &storage, &*log)
                    } else {
                        take_job(&db, &storage, &*log)
                    };
                    if !worked {
                        for _ in 0..20 {
                            if stop.load(Ordering::Relaxed) {
                                break;
                            }
                            std::thread::sleep(Duration::from_millis(100));
                        }
                    }
                }
            })
        })
        .collect();
    for w in workers {
        let _ = w.join();
    }
}

fn panic_text(p: Box<dyn std::any::Any + Send>) -> String {
    p.downcast_ref::<String>()
        .cloned()
        .or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string()))
        .unwrap_or_else(|| "the job crashed".into())
}

/// One preparation from the queue, if there is one.
pub fn take_job(db: &Connection, storage: &Storage, log: &dyn Fn(&str)) -> bool {
    let cs = CloudStore::new(db, now_ms());
    let Ok(Some((job, cloud))) = cs.claim_job() else { return false };
    log(&format!("job {job} (prepare) on cloud {cloud} started"));
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| prepare_cloud(db, storage, &cloud, log))).unwrap_or_else(|p| Err(panic_text(p)));
    let cs = CloudStore::new(db, now_ms());
    match r {
        Ok(()) => {
            let _ = cs.finish_job(job, "done", None);
            log(&format!("job {job} (prepare) on cloud {cloud} done"));
        }
        Err(e) => {
            let reason: String = e.chars().take(500).collect();
            let _ = cs.finish_job(job, "failed", Some(&reason));
            if cs.get(&cloud).ok().flatten().is_some() {
                let _ = cs.set_status(&cloud, "failed", None, Some(&reason));
            }
            log(&format!("job {job} (prepare) on cloud {cloud} failed: {reason}"));
        }
    }
    true
}

/// One long run from the queue, if there is one.
pub fn take_run(db: &Connection, storage: &Storage, log: &dyn Fn(&str)) -> bool {
    let rs = RunStore::new(db, now_ms());
    let Ok(Some(run)) = rs.claim() else { return false };
    let id = run["id"].as_i64().unwrap_or(0);
    log(&format!(
        "run {id} ({}) in project {} started",
        run["kind"].as_str().unwrap_or(""),
        run["project_id"].as_str().unwrap_or("")
    ));
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| execute_run(db, storage, &run, log))).unwrap_or_else(|p| Err(panic_text(p)));
    if let Err(e) = r {
        let reason: String = e.chars().take(500).collect();
        let _ = RunStore::new(db, now_ms()).finish(id, "failed", Some(&reason));
        log(&format!("run {id} failed: {reason}"));
    }
    true
}
