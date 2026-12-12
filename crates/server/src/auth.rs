// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Users and sessions (`auth.js`): argon2id passwords in PHC strings (the
//! Node server's @node-rs/argon2 writes the same), session tokens of which
//! only the SHA-256 reaches the database, the login brake in memory.

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Value, json};

use crate::util::{Locked, base64url, iso, random_bytes, sha256_hex};

const PASSWORD_MIN: usize = 12;
/// A session lives this long without being used [ms].
pub const SESSION_IDLE: i64 = 30 * 24 * 3600 * 1000;
/// A session is renewed at most this often [ms]: every page asks for /api/me (Caddy's forward_auth, for each of
/// its files), and a write per request is a write the next request waits for. Against 30 days, an hour is nothing.
pub const SESSION_RENEW: i64 = 3600 * 1000;
pub const BRAKE_ATTEMPTS: u32 = 5;
const BRAKE_MS: i64 = 60 * 1000;
/// Failed sign-ins from one address, whatever the logins, before the address waits: one who tries a common
/// password on many logins is braked as one who tries many on one.
pub const ADDRESS_ATTEMPTS: u32 = 20;
/// How long failures of an address are counted together, and how long it then waits [ms].
const ADDRESS_WINDOW_MS: i64 = 15 * 60 * 1000;
pub const COOKIE: &str = "ra_session";

/// A user row.
#[derive(Clone, Debug)]
pub struct User {
    pub id: i64,
    pub login: String,
    pub name: String,
    pub password_hash: String,
    pub role: String,
    pub active: bool,
    pub must_change_password: bool,
    pub can_edit_clouds: bool,
    pub created_at: String,
    pub last_login_at: Option<String>,
}

impl User {
    pub fn from_row(r: &Row) -> rusqlite::Result<User> {
        Ok(User {
            id: r.get("id")?,
            login: r.get("login")?,
            name: r.get("name")?,
            password_hash: r.get("password_hash")?,
            role: r.get("role")?,
            active: r.get::<_, i64>("active")? != 0,
            must_change_password: r.get::<_, i64>("must_change_password")? != 0,
            can_edit_clouds: r.get::<_, Option<i64>>("can_edit_clouds").unwrap_or(Some(0)).unwrap_or(0) != 0,
            created_at: r.get("created_at")?,
            last_login_at: r.get("last_login_at")?,
        })
    }

    /// The user as the API shows them — never the hash (`publicUser`).
    pub fn public(&self) -> Value {
        json!({
            "id": self.id, "login": self.login, "name": self.name, "role": self.role, "active": self.active,
            "mustChangePassword": self.must_change_password, "canEditClouds": self.can_edit_clouds,
            "createdAt": self.created_at, "lastLoginAt": self.last_login_at,
        })
    }

    /// Whether the user may change point clouds (`mayEditClouds`, decision 203).
    pub fn may_edit_clouds(&self) -> bool {
        self.role == "admin" || self.can_edit_clouds
    }
}

/// The login of the one implicit user of the local package.
pub const LOCAL_LOGIN: &str = "local";

/// The one user of the local package (`ensureLocalUser`): made once, never signed in as.
pub fn ensure_local_user(db: &Connection, now_iso: String) -> rusqlite::Result<i64> {
    if let Some(u) = user_by_login(db, LOCAL_LOGIN)? {
        return Ok(u.id);
    }
    db.execute(
        "INSERT INTO user (login, name, password_hash, role, active, must_change_password, created_at) VALUES (?, 'Lokal', ?, 'admin', 1, 0, ?)",
        params![LOCAL_LOGIN, crate::util::hex(&random_bytes(32)), now_iso],
    )?;
    Ok(db.last_insert_rowid())
}

pub fn hash_password(password: &str) -> String {
    let salt = SaltString::encode_b64(&random_bytes(16)).expect("salt");
    Argon2::default().hash_password(password.as_bytes(), &salt).expect("argon2").to_string()
}

pub fn verify_password(stored: &str, password: &str) -> bool {
    PasswordHash::new(stored).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
}

/// A hash no password matches, made once: checked against where there is no user, so that an unknown login
/// takes as long as a known one with a wrong password and the time does not tell which logins exist.
fn no_user_hash() -> &'static str {
    static HASH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HASH.get_or_init(|| hash_password(&random_password()))
}

/// Whether `password` is the user's — an active user's; the hash is checked either way, for the same time.
pub fn password_matches(user: Option<&User>, password: &str) -> bool {
    match user {
        Some(u) => verify_password(&u.password_hash, password) && u.active,
        None => {
            let _ = verify_password(no_user_hash(), password);
            false
        }
    }
}

/// `passwordAcceptable`: a string of at least 12 code points.
pub fn password_acceptable(p: Option<&Value>) -> bool {
    p.and_then(Value::as_str).is_some_and(|s| s.chars().count() >= PASSWORD_MIN)
}

pub fn random_password() -> String {
    base64url(&random_bytes(15))
}

pub fn user_by_id(db: &Connection, id: i64) -> rusqlite::Result<Option<User>> {
    db.query_row("SELECT * FROM user WHERE id = ?", [id], User::from_row).optional()
}

pub fn user_by_login(db: &Connection, login: &str) -> rusqlite::Result<Option<User>> {
    db.query_row("SELECT * FROM user WHERE login = ?", [login.trim()], User::from_row).optional()
}

pub fn create_user(db: &Connection, login: &str, name: &str, password: &str, role: &str, must_change: bool, now: i64) -> rusqlite::Result<User> {
    db.execute(
        "INSERT INTO user (login, name, password_hash, role, active, must_change_password, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
        params![login.trim(), name.trim(), hash_password(password), role, must_change as i64, iso(now)],
    )?;
    Ok(user_by_id(db, db.last_insert_rowid())?.unwrap())
}

pub fn set_password(db: &Connection, user_id: i64, password: &str, must_change: bool) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE user SET password_hash = ?, must_change_password = ? WHERE id = ?",
        params![hash_password(password), must_change as i64, user_id],
    )?;
    Ok(())
}

/// Failed logins of one login and address.
#[derive(Clone, Copy, Debug, Default)]
pub struct Failure {
    pub count: u32,
    pub until: i64,
    pub last: i64,
}

fn key(login: &str, address: &str) -> String {
    format!("{}|{address}", login.to_lowercase())
}

/// Seconds until this login may be tried again from this address, or 0: the longer of the login's brake there
/// and the address's own.
pub fn braked(app: &crate::app::App, login: &str, address: &str) -> i64 {
    let now = app.now();
    let left = |f: Option<&Failure>| match f {
        Some(f) if f.until > now => (f.until - now + 999) / 1000,
        _ => 0,
    };
    let login_left = left(app.failures.locked().get(&key(login, address)));
    let address_left = left(app.failed_addresses.locked().get(address));
    login_left.max(address_left)
}

/// Check a login: the user, or none — the same for an unknown login, a wrong password and a deactivated user.
pub fn check(app: &crate::app::App, db: &Connection, login: &str, password: &str, address: &str) -> rusqlite::Result<Option<User>> {
    let k = key(login, address);
    let user = user_by_login(db, login)?;
    if password_matches(user.as_ref(), password) {
        app.failures.locked().remove(&k);
        return Ok(user);
    }
    record_failure(app, login, address);
    Ok(None)
}

/// The failures of `login` from `address` forgotten: it was given the right password.
pub fn clear_failures(app: &crate::app::App, login: &str, address: &str) {
    app.failures.locked().remove(&key(login, address));
}

/// A failed login of `login` from `address`, counted toward the brake.
pub fn record_failure(app: &crate::app::App, login: &str, address: &str) {
    let now = app.now();
    let mut all = app.failures.locked();
    let f = all.entry(key(login, address)).or_default();
    if f.until != 0 && f.until <= now {
        f.count = 0;
        f.until = 0;
    }
    f.count += 1;
    f.last = now;
    if f.count >= BRAKE_ATTEMPTS {
        f.until = now + BRAKE_MS;
    }
    drop(all);
    // The address's own count, over a longer while; a sign-in that succeeds does not reset it.
    let mut by_address = app.failed_addresses.locked();
    let a = by_address.entry(address.to_string()).or_default();
    if (a.until != 0 && a.until <= now) || now - a.last > ADDRESS_WINDOW_MS {
        a.count = 0;
        a.until = 0;
    }
    a.count += 1;
    a.last = now;
    if a.count >= ADDRESS_ATTEMPTS {
        a.until = now + ADDRESS_WINDOW_MS;
    }
}

/// Open a session; the token for the cookie.
pub fn open_session(db: &Connection, user_id: i64, now: i64) -> rusqlite::Result<String> {
    let token = base64url(&random_bytes(32));
    db.execute(
        "INSERT INTO session (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)",
        params![sha256_hex(token.as_bytes()), user_id, iso(now), iso(now), iso(now + SESSION_IDLE)],
    )?;
    db.execute("UPDATE user SET last_login_at = ? WHERE id = ?", params![iso(now), user_id])?;
    Ok(token)
}

/// The user behind a session token, the session renewed.
pub fn resolve_session(db: &Connection, token: Option<&str>, now: i64) -> rusqlite::Result<Option<User>> {
    let Some(token) = token.filter(|t| !t.is_empty()) else { return Ok(None) };
    let h = sha256_hex(token.as_bytes());
    let Some((user_id, expires, last_seen)) = db
        .query_row("SELECT user_id, expires_at, last_seen_at FROM session WHERE token_hash = ?", [&h], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        })
        .optional()?
    else {
        return Ok(None);
    };
    if expires < iso(now) {
        db.execute("DELETE FROM session WHERE token_hash = ?", [&h])?;
        return Ok(None);
    }
    let user = user_by_id(db, user_id)?;
    let Some(user) = user.filter(|u| u.active) else {
        db.execute("DELETE FROM session WHERE user_id = ?", [user_id])?;
        return Ok(None);
    };
    if crate::util::parse_iso(&last_seen).is_none_or(|seen| now - seen >= SESSION_RENEW || now < seen) {
        db.execute(
            "UPDATE session SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?",
            params![iso(now), iso(now + SESSION_IDLE), h],
        )?;
    }
    Ok(Some(user))
}

pub fn close_session(db: &Connection, token: Option<&str>) -> rusqlite::Result<()> {
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        db.execute("DELETE FROM session WHERE token_hash = ?", [sha256_hex(t.as_bytes())])?;
    }
    Ok(())
}

/// Every session of the user but the one of `token`: after a password change, wherever else one was signed in.
pub fn close_other_sessions(db: &Connection, user_id: i64, token: Option<&str>) -> rusqlite::Result<()> {
    let keep = token.map(|t| sha256_hex(t.as_bytes())).unwrap_or_default();
    db.execute("DELETE FROM session WHERE user_id = ? AND token_hash != ?", params![user_id, keep])?;
    Ok(())
}

pub fn close_all_sessions(db: &Connection, user_id: i64) -> rusqlite::Result<()> {
    db.execute("DELETE FROM session WHERE user_id = ?", [user_id])?;
    Ok(())
}

/// Drop expired sessions, and failed logins nobody has repeated for a brake's length.
pub fn sweep(app: &crate::app::App, db: &Connection) -> rusqlite::Result<()> {
    let now = app.now();
    db.execute("DELETE FROM session WHERE expires_at < ?", [iso(now)])?;
    app.failures
        .locked()
        .retain(|_, f| !(if f.until != 0 { f.until <= now } else { f.last + BRAKE_MS <= now }));
    app.failed_addresses
        .locked()
        .retain(|_, f| !(if f.until != 0 { f.until <= now } else { f.last + ADDRESS_WINDOW_MS <= now }));
    Ok(())
}
