// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The router as the browser's local version runs it (decision 0028,
//! crates/server-wasm): one implicit user, what needs a disk, the network or
//! jobs answered `browser_off`, clouds prepared by the page and read by the
//! service worker (decision 0030), and the site's pages under /local/.

use rail_across_server::app::{App, Settings};
use rail_across_server::db::open_database;
use serde_json::Value;

fn app(static_root: Option<std::path::PathBuf>) -> App {
    let db = open_database(":memory:", "2026-12-08T00:00:00.000Z").unwrap();
    App::new(
        db,
        Settings {
            secure_cookie: false,
            local: true,
            browser: true,
            static_root,
            ..Settings::default()
        },
    )
}

fn json(app: &App, method: &str, url: &str, body: Option<&str>) -> (u16, Value) {
    let headers = if body.is_some() {
        vec![("Content-Type".into(), "application/json".into())]
    } else {
        vec![]
    };
    let (status, _, out) = app.call(method, url, headers, body.unwrap_or("").as_bytes().to_vec());
    (status, serde_json::from_slice(&out).unwrap_or(Value::Null))
}

#[test]
fn one_user_and_what_is_off() {
    let app = app(None);
    let (status, me) = json(&app, "GET", "/api/me", None);
    assert_eq!(status, 200);
    assert_eq!((me["user"]["local"].as_bool(), me["user"]["browser"].as_bool()), (Some(true), Some(true)));
    assert_eq!(json(&app, "GET", "/api/health", None).1["browser"], true);
    let (status, made) = json(&app, "POST", "/api/projects", Some(r#"{"title":"Bahnhof"}"#));
    assert_eq!(status, 201, "{made}");
    let id = made["projectId"].as_str().unwrap().to_string();
    // The lists answer, empty; making what needs the server is refused.
    let clouds = json(&app, "GET", &format!("/api/projects/{id}/clouds"), None);
    assert_eq!(clouds.1["clouds"], serde_json::json!([]), "{clouds:?}");
    assert_eq!(clouds.1["local"]["points"].as_f64(), Some(100_000_000.0));
    for (method, url, body) in [
        ("PUT", format!("/api/projects/{id}/clouds/00000000-0000-0000-0000-000000000000/raw"), Some("{}")),
        ("POST", format!("/api/projects/{id}/shares"), Some("{}")),
        ("POST", format!("/api/projects/{id}/container"), Some("{}")),
        ("POST", "/api/terrain".to_string(), Some(r#"{"lnglat":[]}"#)),
        ("GET", "/api/osrd".to_string(), None),
    ] {
        let (status, answer) = json(&app, method, &url, body);
        assert_eq!((status, answer["error"].as_str()), (501, Some("browser_off")), "{method} {url}");
    }
}

fn call(app: &App, method: &str, url: &str, body: &str) -> (u16, Vec<(String, String)>, Value) {
    let headers = if body.is_empty() {
        vec![]
    } else {
        vec![("Content-Type".into(), "application/json".into())]
    };
    let (status, headers, out) = app.call(method, url, headers, body.as_bytes().to_vec());
    (status, headers, serde_json::from_slice(&out).unwrap_or(Value::Null))
}

fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

#[test]
fn clouds_prepared_by_the_page() {
    let app = app(None);
    let (_, made) = json(&app, "POST", "/api/projects", Some(r#"{"title":"Bahnhof"}"#));
    let id = made["projectId"].as_str().unwrap().to_string();
    let clouds = format!("/api/projects/{id}/clouds");
    let delivery = r#"{"name":"Fahrt","fileName":"fahrt.laz","fileSize":1000,"format":"laz","crs":25832,"heightEpsg":7837,"pointCount":3000000}"#;
    // Too many points for the page, and what only a server keeps, are refused.
    let (status, _, answer) = call(&app, "POST", &clouds, &delivery.replace("3000000", "200000000"));
    assert_eq!((status, answer["error"].as_str()), (422, Some("cloud_local_limit")));
    let (status, _, answer) = call(
        &app,
        "POST",
        &clouds,
        &delivery.replace(r#""format":"laz""#, r#""format":"laz","thinned":true"#),
    );
    assert_eq!((status, answer["error"].as_str()), (501, Some("browser_off")));
    let (status, _, made) = call(&app, "POST", &clouds, delivery);
    assert_eq!(status, 201, "{made}");
    let cid = made["cloud"]["id"].as_str().unwrap().to_string();
    assert_eq!(made["cloud"]["status"], "uploading");
    let cloud = format!("{clouds}/{cid}");
    // Not ready, it has no tiles; an incomplete summary is refused.
    assert_eq!(call(&app, "GET", &format!("{cloud}/L1/index"), "").0, 404);
    assert_eq!(call(&app, "POST", &format!("{cloud}/ready"), r#"{"points":5}"#).0, 422);
    let ready = r#"{"points":900000,"bytes":4000000,"rgb":false,
        "bounds":{"minE":1,"minN":2,"minZ":3,"maxE":4,"maxN":5,"maxZ":6},
        "levels":[{"level":1,"points":900000,"bytes":3500000,"tiles":40,"segments":80},{"level":2,"points":100000,"bytes":500000,"tiles":5,"segments":5}]}"#;
    let (status, _, done) = call(&app, "POST", &format!("{cloud}/ready"), ready);
    assert_eq!(status, 200, "{done}");
    assert_eq!(
        (done["cloud"]["status"].as_str(), done["cloud"]["points"].as_i64()),
        (Some("ready"), Some(900000))
    );
    assert_eq!(call(&app, "POST", &format!("{cloud}/ready"), ready).0, 409);
    // Its files: the path the service worker reads, ranges checked into the body.
    let (status, headers, _) = call(&app, "GET", &format!("{cloud}/L1/index"), "");
    assert_eq!(
        (status, header(&headers, "x-ra-local-file")),
        (200, Some(format!("{id}/{cid}/index-L1.json").as_str()))
    );
    let (status, headers, ranges) = call(&app, "POST", &format!("{cloud}/L2/ranges"), r#"{"ranges":[[0,10],[20,5]]}"#);
    assert_eq!(
        (status, header(&headers, "x-ra-local-file")),
        (200, Some(format!("{id}/{cid}/tiles-L2.bin").as_str()))
    );
    assert_eq!(ranges, serde_json::json!([[0, 10], [20, 5]]));
    assert_eq!(call(&app, "POST", &format!("{cloud}/L2/ranges"), r#"{"ranges":[[0,-1]]}"#).0, 422);
    // Re-referenced as on a server.
    let matrix = "[1,0,0,0, 0,1,0,0, 0,0,1,0, 0.5,0,0,1]";
    let (status, _, t) = call(&app, "POST", &format!("{cloud}/transforms"), &format!(r#"{{"matrix":{matrix},"crs":25832}}"#));
    assert_eq!(status, 201, "{t}");
    // Deleted: the worker is asked to remove its folder.
    let (status, headers, _) = call(&app, "DELETE", &cloud, "{}");
    assert_eq!((status, header(&headers, "x-ra-local-remove")), (204, Some(format!("{id}/{cid}").as_str())));
    assert_eq!(json(&app, "GET", &clouds, None).1["clouds"], serde_json::json!([]));
}

#[test]
fn pages_under_local() {
    let root = std::env::temp_dir().join(format!("ra-browser-site-{}", std::process::id()));
    std::fs::create_dir_all(root.join("layout")).unwrap();
    std::fs::write(root.join("local-start.html"), "start").unwrap();
    std::fs::write(root.join("layout/index.html"), "layout").unwrap();
    let app = app(Some(root.clone()));
    let page = |url: &str, worker: bool| {
        let mut headers = vec![("Accept".to_string(), "text/html".to_string())];
        if worker {
            headers.push(("X-RA-Local".into(), "1".into()));
        }
        String::from_utf8(app.call("GET", url, headers, vec![]).2).unwrap()
    };
    // Without the worker its start; with it the site's page under the path without /local.
    assert_eq!(page("/local/layout/", false), "start");
    assert_eq!(page("/local/layout/", true), "layout");
    assert_eq!(page("/layout/", false), "layout");
    let _ = std::fs::remove_dir_all(root);
}
