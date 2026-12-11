// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The container `.railacross` with the project's point clouds
//! (`container.rs`): asked for with the file the browser built, made by the
//! service rail-across-cloudjobs from the clouds' export files — it may take
//! minutes —, asked after, then fetched as a download — a container may be
//! gigabytes, which the browser saves to disk as it comes. A made container is
//! kept a day, then swept away.

use std::fs;
use std::time::SystemTime;

use serde_json::{Value, json};

use crate::app::Ctx;
use crate::clouds::store::CloudStore;
use crate::container::{CONTAINER_TYPE, ContainerJob, ContainerStore, KEEP, container_path, export_encoding};
use crate::http::{ApiError, Res, Resp};
use crate::routes::clouds::{file_response, project_or_404, storage};
use crate::routes::not_found;

fn container_id_ok(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// Files in the containers' folder older than they are kept: halves left
/// behind by a stop, and whole ones whose row is gone.
fn sweep(dir: &std::path::Path) {
    let Ok(list) = fs::read_dir(dir) else { return };
    let now = SystemTime::now();
    for e in list.flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| now.duration_since(t).is_ok_and(|d| d > KEEP));
        if old {
            let _ = fs::remove_file(e.path());
        }
    }
}

/// POST /api/projects/:id/container — `{ file, clouds? }`: the file
/// rail-across-1.0 as the browser made it, and which clouds go along (all
/// ready ones with an export file where not said), each as its export file
/// is kept — LAZ, or Draco where it was uploaded to be saved compressed. The
/// service rail-across-cloudjobs makes it; 202 `{ container: { id, status:
/// 'queued', … } }`, asked after at GET …/container/:cid, fetched from
/// GET …/container/:cid/file.
pub fn create(ctx: &mut Ctx) -> Res {
    let u = ctx.user()?.clone();
    let p = project_or_404(ctx, &u)?;
    let b = ctx.req.json().clone();
    let Some(file) = b.get("file").filter(|f| f.get("format").and_then(Value::as_str) == Some("rail-across")) else {
        return Err(ApiError::new(422, "container_file"));
    };
    let cs = CloudStore::new(&ctx.db, ctx.now());
    let listed: Vec<_> = cs.list(&p)?.into_iter().filter(|c| c.status == "ready" && !c.export.is_empty()).collect();
    let ready: Vec<String> = listed.iter().map(|c| c.id.clone()).collect();
    let chosen = match b.get("clouds").filter(|v| !v.is_null()) {
        None => ready,
        Some(ids) => {
            let Some(ids) = ids
                .as_array()
                .and_then(|a| a.iter().map(|v| v.as_str().map(String::from)).collect::<Option<Vec<_>>>())
            else {
                return Err(ApiError::new(422, "container_clouds"));
            };
            if !ids.iter().all(|id| ready.contains(id)) {
                return Err(ApiError::new(422, "container_clouds"));
            }
            ready.into_iter().filter(|c| ids.contains(c)).collect()
        }
    };
    let st = storage(ctx)?;
    fs::create_dir_all(st.containers())?;
    sweep(&st.containers());
    let store = ContainerStore::new(&ctx.db, ctx.now());
    store.prune(&st)?;
    let id: String = rand::random::<[u8; 16]>().iter().map(|b| format!("{b:02x}")).collect();
    let draco = |c: &crate::clouds::store::Cloud| export_encoding(&serde_json::from_str(&c.export).unwrap_or(Value::Null)) == "draco";
    let all_draco = !chosen.is_empty() && listed.iter().filter(|c| chosen.contains(&c.id)).all(draco);
    store.create(
        &id,
        &p,
        if all_draco { "draco" } else { "laz" },
        &rail_across_js::stringify(file),
        &chosen,
        u.id,
    )?;
    let job = store.get(&p, &id)?.unwrap();
    Ok(Resp::json(202, json!({ "container": job.to_json() })))
}

fn job_or_404(ctx: &mut Ctx) -> Result<(ContainerJob, crate::clouds::Storage), ApiError> {
    let u = ctx.user()?.clone();
    let p = project_or_404(ctx, &u)?;
    let id = ctx.req.param("cid").to_string();
    if !container_id_ok(&id) {
        return Err(not_found());
    }
    let job = ContainerStore::new(&ctx.db, ctx.now()).get(&p, &id)?.ok_or_else(not_found)?;
    Ok((job, storage(ctx)?))
}

/// GET /api/projects/:id/container/:cid — how far it is: `{ container: { id,
/// status, progress, bytes, clouds, encoding, error } }`; 404 once swept away.
pub fn status(ctx: &mut Ctx) -> Res {
    let (job, _) = job_or_404(ctx)?;
    Ok(Resp::ok(json!({ "container": job.to_json() })))
}

/// The name a container is saved under: `name` as asked, `.railacross` at its end.
fn file_name(asked: Option<&String>) -> String {
    let name: String = asked
        .map(|n| n.trim().chars().filter(|c| !c.is_control() && !"/\\\"".contains(*c)).take(200).collect())
        .unwrap_or_default();
    let name = if name.is_empty() { "project".to_string() } else { name };
    if name.to_lowercase().ends_with(".railacross") {
        name
    } else {
        format!("{name}.railacross")
    }
}

/// RFC 5987: a header value's UTF-8, percent-encoded.
fn percent(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// GET /api/projects/:id/container/:cid/file?name= — the made container, as
/// a download (in ranges as asked); 409 `container_not_ready` while it is
/// being made, 404 once swept away.
pub fn file(ctx: &mut Ctx) -> Res {
    let (job, st) = job_or_404(ctx)?;
    if job.status != "ready" {
        return Err(ApiError::new(409, "container_not_ready").with("status", json!(job.status)));
    }
    let path = container_path(&st, &job.project_id, &job.id);
    let size = match fs::metadata(&path) {
        Ok(m) => m.len(),
        Err(_) => return Err(not_found()),
    };
    let name = file_name(ctx.req.query.get("name"));
    let ascii: String = name.chars().map(|c| if c.is_ascii() && c != '%' { c } else { '_' }).collect();
    Ok(file_response(ctx, path, size, &format!("\"{}\"", job.id), CONTAINER_TYPE).header(
        "content-disposition",
        format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{}", percent(&name)),
    ))
}
