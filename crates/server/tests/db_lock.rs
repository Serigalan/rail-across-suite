// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The one database connection: let go while a request waits on the network,
//! and taken again after a request panicked while holding it.

use std::sync::mpsc::{channel, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rail_across_server::app::{App, Db, Settings};
use rail_across_server::db::open_database;
use rail_across_server::terrain::store::TileStore;

fn app() -> App {
    let db = open_database(":memory:", "2026-12-11T00:00:00.000Z").unwrap();
    App::new(
        db,
        Settings {
            secure_cookie: false,
            local: true,
            ..Settings::default()
        },
    )
}

fn tmp() -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("ra-db-lock-{}", rail_across_server::util::uuid()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn a_request_waiting_on_a_download_lets_the_others_through() {
    let (started_tx, started) = sync_channel::<()>(1);
    let (go, go_rx) = channel::<()>();
    let (started_tx, go_rx) = (Mutex::new(Some(started_tx)), Mutex::new(Some(go_rx)));
    let mut app = app();
    // A download that hangs until the test lets it finish.
    app.terrain = TileStore::new(
        tmp(),
        Arc::new(move |_: &str| {
            if let Some(tx) = started_tx.lock().unwrap().take() {
                let _ = tx.send(());
            }
            // Every later download goes through once the first was let go.
            let mut rx = go_rx.lock().unwrap();
            if let Some(r) = rx.as_ref() {
                let _ = r.recv_timeout(Duration::from_secs(20));
                *rx = None;
            }
            Ok(None)
        }),
    );
    let app = Arc::new(app);
    let a = app.clone();
    let terrain = std::thread::spawn(move || {
        let body = br#"{"lnglat":[[11.0,50.9]]}"#.to_vec();
        a.call("POST", "/api/terrain", vec![("Content-Type".into(), "application/json".into())], body).0
    });
    started.recv_timeout(Duration::from_secs(20)).expect("the download began");
    let (answered_tx, answered) = channel();
    let b = app.clone();
    std::thread::spawn(move || {
        let _ = answered_tx.send(b.call("GET", "/api/health", vec![], vec![]).0);
    });
    let health = answered.recv_timeout(Duration::from_secs(5));
    go.send(()).unwrap();
    assert_eq!(health, Ok(200), "/api/health waited for the download");
    assert_eq!(terrain.join().unwrap(), 200);
}

#[test]
fn a_panic_holding_the_connection_leaves_neither_a_dead_lock_nor_an_open_transaction() {
    let app = Arc::new(app());
    let a = app.clone();
    let crashed = std::thread::spawn(move || {
        let db = Db::lock(&a.db);
        db.execute_batch("BEGIN; CREATE TABLE half (x); INSERT INTO half VALUES (1);").unwrap();
        panic!("a handler's bug");
    })
    .join();
    assert!(crashed.is_err());
    assert!(app.db.is_poisoned());
    let db = Db::lock(&app.db);
    assert!(db.is_autocommit());
    let half: i64 = db
        .query_row("SELECT count(*) FROM sqlite_master WHERE name = 'half'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(half, 0);
    drop(db);
    assert_eq!(app.call("GET", "/api/health", vec![], vec![]).0, 200);
}
