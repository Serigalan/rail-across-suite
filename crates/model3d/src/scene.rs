// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The model of a variant: its objects, each a triangle mesh (or one shape
//! placed many times — the sleepers) in a frame, with the suite's id, name,
//! kind and plan status; and what could not be modelled and why.
//!
//! The variant is a record (as the page holds it) or an infra-data document;
//! the discipline domains the page is editing may be handed in beside it
//! (`domains`), so that the model shows what the page shows, the preview
//! included. With `day`, only what stands that day.

use std::collections::BTreeMap;

use rail_across_switch::gradient::{Coupling, branch_spans, switch_couplings};
use rail_across_switch::laid::{Laid, laid_turnouts};
use rail_across_switch::sleepers::{SleeperOptions, catalogue_form};
use rail_across_track::cross_section::{
    DEFAULT_RAIL, DEFAULT_SLEEPER, cant_angle, cant_pivot, cross_section, platform_section, read_pts, rotate_point, rotate_points_about, sleeper,
};
use rail_across_track::joints::{Joined, joined_heights};
use rail_across_track::switch_model::{port_end, port_track, turnout_diverging_port, turnout_line_port};
use serde_json::{Value, json};

use crate::along::{Axis, Sample};
use crate::base64;
use crate::frame::{Frame, plane_origin};
use crate::mesh::Mesh;

/// The distance of two sleepers [m].
pub const SLEEPER_SPACING: f64 = 0.6;
/// How far the ballast reaches beyond the sleepers' ends [m].
const BALLAST_SHOULDER: f64 = 0.4;
/// The cant over this distance [mm] raises a sleeper by so many millimetres per metre across.
const CANT_BASE: f64 = 1500.0;
/// How deep the ballast lies under the sleepers [m].
const BALLAST_DEPTH: f64 = 0.3;
/// The slope of the ballast's flanks (horizontal per vertical).
const BALLAST_SLOPE: f64 = 1.5;
/// How far beyond the ballast's foot the terrain gives way [m]: the cant turns the ballast a little.
const CORRIDOR_MARGIN: f64 = 0.3;
/// How far under the ballast's bottom the terrain is lowered [m].
const CORRIDOR_BELOW: f64 = 0.05;
/// The formation under the top of the rail [m], where structures stand on it.
const FORMATION: f64 = 0.8;
/// Where a signal stands without an offset [m from the axis].
const SIGNAL_OFFSET: f64 = 3.0;
/// Where a mast stands without an offset [m from the axis].
const MAST_OFFSET: f64 = 3.3;
/// How high a mast reaches over the top of the rail [m].
const MAST_HEIGHT: f64 = 8.0;
/// The cantilever's height over the top of the rail [m].
const CANTILEVER_HEIGHT: f64 = 6.6;
/// A contact wire's height without one stated [m].
const WIRE_HEIGHT: f64 = 5.5;
/// How thick a contact wire is drawn [m]: more than its 12 mm, so that it shows.
const WIRE_WIDTH: f64 = 0.04;

/// What an object is: its IFC entity and how it looks follow from it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Rail,
    Sleepers,
    Ballast,
    Platform,
    BufferStop,
    Signal,
    Mast,
    ContactWire,
    NoiseBarrier,
    RetainingWall,
    BridgeDeck,
}

impl Kind {
    pub fn key(self) -> &'static str {
        match self {
            Kind::Rail => "rail",
            Kind::Sleepers => "sleepers",
            Kind::Ballast => "ballast",
            Kind::Platform => "platform",
            Kind::BufferStop => "bufferStop",
            Kind::Signal => "signal",
            Kind::Mast => "mast",
            Kind::ContactWire => "contactWire",
            Kind::NoiseBarrier => "noiseBarrier",
            Kind::RetainingWall => "retainingWall",
            Kind::BridgeDeck => "bridgeDeck",
        }
    }

    /// Its colour, RGB 0–1: the map's and the file's.
    pub fn color(self) -> [f64; 3] {
        match self {
            Kind::Rail => [0.08, 0.08, 0.09],
            Kind::Sleepers => [0.84, 0.84, 0.82],
            Kind::Ballast => [0.30, 0.30, 0.31],
            Kind::Platform => [0.80, 0.80, 0.78],
            Kind::BufferStop => [0.85, 0.15, 0.15],
            Kind::Signal => [0.15, 0.16, 0.18],
            Kind::Mast => [0.55, 0.58, 0.60],
            Kind::ContactWire => [0.72, 0.45, 0.20],
            Kind::NoiseBarrier => [0.36, 0.52, 0.40],
            Kind::RetainingWall => [0.66, 0.64, 0.60],
            Kind::BridgeDeck => [0.62, 0.62, 0.64],
        }
    }
}

/// One shape of an object placed: at `at`, its axes (along, left, up), `k` frame units per metre.
#[derive(Clone, Debug)]
pub struct Instance {
    pub at: [f64; 3],
    pub axes: [[f64; 3]; 3],
    pub k: f64,
}

#[derive(Clone, Debug)]
pub struct Object {
    /// The object's own id: the suite object's, and which of its parts.
    pub id: String,
    /// The id of the suite's object it is made from.
    pub source: String,
    pub kind: Kind,
    pub name: String,
    /// The track it belongs to.
    pub track: Option<String>,
    /// What the plan says of it: existing, new, removal.
    pub status: &'static str,
    /// The mesh — the shape of each instance where it has instances.
    pub mesh: Mesh,
    pub instances: Vec<Instance>,
    /// Its track states no gradient: its heights are over 0, for the map to lay on the ground.
    pub draped: bool,
}

impl Object {
    /// The mesh with every instance placed.
    pub fn whole(&self) -> Mesh {
        if self.instances.is_empty() {
            return self.mesh.clone();
        }
        let mut m = Mesh::default();
        for i in &self.instances {
            m.append(&self.mesh.placed(i.at, i.axes, i.k));
        }
        m
    }
}

/// A track as the model has it.
#[derive(Clone, Debug)]
pub struct TrackPart {
    pub id: String,
    pub name: String,
    pub status: &'static str,
    /// The axis at the top of the rail, sample by sample, in the frame.
    pub axis: Vec<[f64; 3]>,
    /// Whether the track states a gradient.
    pub has_heights: bool,
}

#[derive(Clone, Debug)]
pub struct Note {
    pub code: &'static str,
    pub collection: &'static str,
    pub id: String,
    pub why: &'static str,
}

impl Note {
    pub fn to_json(&self) -> Value {
        json!({ "code": self.code, "collection": self.collection, "id": self.id, "why": self.why })
    }
}

/// Where the terrain gives way to a track on the map: along its axis, how
/// wide and how deep — the ground is lowered there to under its ballast.
#[derive(Clone, Debug)]
pub struct Corridor {
    pub track: String,
    /// Per sample: x, y in the frame, the ballast's bottom [m, the track's
    /// heights' datum], half the width the ground gives way over [m].
    pub points: Vec<[f64; 4]>,
}

pub struct Scene {
    pub frame: Frame,
    pub tracks: Vec<TrackPart>,
    pub objects: Vec<Object>,
    pub notes: Vec<Note>,
    /// The tracks with a gradient on the map: where the terrain gives way.
    pub corridors: Vec<Corridor>,
    /// The record's title.
    pub title: String,
}

/// Which frame the model is built in.
#[derive(Clone, Copy, PartialEq)]
pub enum FrameKind {
    Map,
    Plane,
    /// The plane `epsg`, in metres from `origin` (easting, northing, height): a 3D view's own.
    At {
        epsg: i64,
        origin: [f64; 3],
    },
}

// ── reading the record ──────────────────────────────────────────────────────

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn text<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn num(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64).filter(|x| x.is_finite())
}

fn id_of(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// The type a track states in its ranges `key` (`rails`, `sleepers`) at a station — the last range holding it — or `default`.
fn superstructure<'t>(track: &'t Value, key: &str, station: f64, default: &'t str) -> &'t str {
    list(track, key)
        .iter()
        .rev()
        .find(|r| station >= num(r, "from").unwrap_or(0.0) && station <= num(r, "to").unwrap_or(f64::INFINITY))
        .and_then(|r| text(r, "type"))
        .unwrap_or(default)
}

/// The rail and the sleeper at a station.
fn kind_at(track: &Value, station: f64) -> (String, String) {
    (
        superstructure(track, "rails", station, DEFAULT_RAIL).to_string(),
        superstructure(track, "sleepers", station, DEFAULT_SLEEPER).to_string(),
    )
}

/// What an object's lifespan says of it (decision 0007).
fn status_of(o: &Value) -> &'static str {
    let Some(l) = o.get("lifespan") else { return "existing" };
    let has = |k: &str| l.get(k).is_some_and(|v| !v.is_null());
    if has("from") {
        "new"
    } else if has("to") {
        "removal"
    } else {
        "existing"
    }
}

/// Whether an object stands on `day` (decision 0007): a day (ISO dates
/// compare as text) from its first day and before its last; `existing` what
/// stands before anything is built, `final` what stands once all is.
fn stands(o: &Value, day: Option<&str>) -> bool {
    let (Some(day), Some(l)) = (day, o.get("lifespan")) else { return true };
    let from = l.get("from").and_then(Value::as_str);
    let to = l.get("to").and_then(Value::as_str);
    match day {
        "existing" => from.is_none(),
        "final" => to.is_none() || to == Some("open"),
        _ => {
            let from_ok = match from {
                None => true,
                Some("open") => false,
                Some(from) => from <= day,
            };
            let to_ok = match to {
                None | Some("open") => true,
                Some(to) => to > day,
            };
            from_ok && to_ok
        }
    }
}

/// A domain's collection: the one handed in where given, else the record's.
fn domain_list<'a>(record: &'a Value, given: &'a Value, domain: &str, collection: &str) -> &'a [Value] {
    let d = match given.get(domain) {
        Some(d) if d.is_object() => d,
        _ => record.get(domain).unwrap_or(&Value::Null),
    };
    d.get("collections").map(|c| list(c, collection)).unwrap_or(&[])
}

/// Where an object stands along a track: (track id, station, signed offset right [m]).
fn location(at: &Value, default_offset: f64) -> Option<(String, f64, f64)> {
    if text(at, "anchor").is_some_and(|a| a != "station") {
        return None;
    }
    let station = num(at, "station")?;
    let side = if text(at, "side") == Some("left") { -1.0 } else { 1.0 };
    Some((id_of(at, "trackId"), station, side * num(at, "offset").unwrap_or(default_offset)))
}

/// A stretch of a track: (track id, from, to, side sign).
fn range(o: &Value) -> Option<(String, f64, f64, f64)> {
    let at = o.get("at").filter(|a| a.is_object()).unwrap_or(o);
    let side = if text(at, "side") == Some("left") { -1.0 } else { 1.0 };
    Some((id_of(at, "trackId"), num(at, "startStation")?, num(at, "endStation")?, side))
}

// ── building ────────────────────────────────────────────────────────────────

/// The profile of a rail and a sleeper, untilted [mm]: (rails left and right, sleeper).
struct Section {
    rails: [Vec<[f64; 2]>; 2],
    rail_height: f64,
    sleeper_length: f64,
    sleeper_width: f64,
    sleeper_height: f64,
}

fn section(rail: &str, sleeper_key: &str) -> Section {
    let cs = cross_section(&json!({ "cant": 0, "rail": rail, "sleeper": sleeper_key }));
    let outline = |k: usize| {
        let mut p = read_pts(&cs["rails"][k]);
        p.pop();
        p
    };
    let rails = [outline(0), outline(1)];
    let rail_height = rails[0].iter().map(|p| -p[1]).fold(0.0, f64::max);
    let sp = sleeper(Some(sleeper_key)).or_else(|| sleeper(Some(DEFAULT_SLEEPER))).expect("default sleeper");
    Section {
        rails,
        rail_height,
        sleeper_length: sp.length,
        sleeper_width: sp.width,
        sleeper_height: sp.height,
    }
}

struct Builder<'a> {
    frame: Frame,
    objects: Vec<Object>,
    notes: Vec<Note>,
    corridors: Vec<Corridor>,
    axes: BTreeMap<String, Axis<'a>>,
    sections: BTreeMap<(String, String), Section>,
}

impl<'a> Builder<'a> {
    fn section(&mut self, rail: &str, sleeper: &str) -> &Section {
        self.sections
            .entry((rail.to_string(), sleeper.to_string()))
            .or_insert_with(|| section(rail, sleeper))
    }

    fn note(&mut self, collection: &'static str, id: String, why: &'static str) {
        self.notes.push(Note {
            code: "not_written",
            collection,
            id,
            why,
        });
    }

    /// The rails, sleepers and ballast of a track.
    fn track_body(&mut self, track: &'a Value, couplings: &[Coupling], covered: &[(f64, f64)], joined: &Joined, status: &'static str) {
        let id = id_of(track, "id");
        let name = text(track, "name").unwrap_or(&id).to_string();
        let mut breaks: Vec<f64> = Vec::new();
        for k in ["rails", "sleepers"] {
            for r in list(track, k) {
                breaks.extend(["from", "to"].iter().filter_map(|e| num(r, e)));
            }
        }
        let Some(mut axis) = Axis::of(track, joined, &self.frame, &breaks) else {
            self.note("tracks", id, "no_geometry");
            return;
        };
        let draped = !axis.has_heights;
        let map = matches!(self.frame, Frame::Mercator { .. });
        let kinds: Vec<(String, String)> = axis.samples.iter().map(|smp| kind_at(track, smp.s)).collect();
        if map && draped {
            // On the map, a track without a gradient lies on the terrain with its
            // ballast's bottom, not with the top of its rails.
            for (smp, (rail, sl)) in axis.samples.iter_mut().zip(&kinds) {
                let depth = ballast_depth(self.section(rail, sl));
                smp.p[2] += depth * smp.k;
            }
        } else if map {
            // Where the terrain gives way to it: to under its ballast, out to the ballast's foot.
            let points = axis
                .samples
                .iter()
                .zip(&kinds)
                .map(|(smp, (rail, sl))| {
                    let sec = self.section(rail, sl);
                    let half = ballast_profile(sec)[2][0] + CORRIDOR_MARGIN;
                    [smp.p[0], smp.p[1], smp.p[2] / smp.k - ballast_depth(sec) - CORRIDOR_BELOW, half]
                })
                .collect();
            self.corridors.push(Corridor { track: id.clone(), points });
        }
        let samples = axis.samples.clone();

        // The rails: a body per run of the same profile, the run's last sample the next one's first.
        let mut runs: Vec<(usize, usize)> = Vec::new();
        let mut first = 0;
        for i in 1..samples.len() {
            if kinds[i].0 != kinds[first].0 {
                runs.push((first, i));
                first = i;
            }
        }
        runs.push((first, samples.len() - 1));
        for (part, &(start, last)) in runs.iter().enumerate() {
            if last <= start {
                continue;
            }
            let run = &samples[start..=last];
            let rail = kinds[start].0.clone();
            let sec_rails = self.section(&rail, &kinds[start].1).rails.clone();
            for (side, profile) in sec_rails.iter().enumerate() {
                let rings: Vec<Vec<[f64; 3]>> = run
                    .iter()
                    .map(|smp| {
                        let turned = rotate_points_about(profile, cant_angle(smp.cant), cant_pivot(smp.cant));
                        turned.iter().map(|[y, z]| smp.point(y / 1000.0, z / 1000.0)).collect()
                    })
                    .collect();
                let mesh = Mesh::sweep(&rings, profile);
                if mesh.is_empty() {
                    continue;
                }
                let which = if side == 0 { "left" } else { "right" };
                self.objects.push(Object {
                    id: format!("{id}/rail-{which}-{part}"),
                    source: id.clone(),
                    kind: Kind::Rail,
                    name: format!("{name} {} {rail}", if side == 0 { "Schiene links" } else { "Schiene rechts" }),
                    track: Some(id.clone()),
                    status,
                    mesh,
                    instances: vec![],
                    draped,
                });
            }
        }

        // The sleepers: one shape per profile, placed every 0.6 m — not where a turnout's sleepers lie
        // (turnout_sleepers), nor where the track is a turnout's branch.
        let mut spans = branch_spans(couplings, track);
        spans.extend_from_slice(covered);
        let mut groups: BTreeMap<(&str, &str), Vec<Instance>> = BTreeMap::new();
        let n = ((axis.length - SLEEPER_SPACING / 2.0) / SLEEPER_SPACING).floor().max(0.0) as usize;
        for j in 0..=n {
            let s = SLEEPER_SPACING / 2.0 + j as f64 * SLEEPER_SPACING;
            if s > axis.length || spans.iter().any(|&(a, b)| s > a && s < b) {
                continue;
            }
            let smp = axis.at(s);
            let key = (
                superstructure(track, "rails", s, DEFAULT_RAIL),
                superstructure(track, "sleepers", s, DEFAULT_SLEEPER),
            );
            groups.entry(key).or_default().push(tilted(&smp));
        }
        for ((rail, sl), instances) in groups {
            let sec = self.section(rail, sl);
            let (l, w, h, rh) = (
                sec.sleeper_length / 2000.0,
                sec.sleeper_width / 2000.0,
                sec.sleeper_height / 1000.0,
                sec.rail_height / 1000.0,
            );
            let shape = Mesh::cuboid([-w, -l, -rh - h], [w, l, -rh]);
            self.objects.push(Object {
                id: format!("{id}/sleepers-{rail}-{sl}"),
                source: id.clone(),
                kind: Kind::Sleepers,
                name: format!("{name} Schwellen {sl}"),
                track: Some(id.clone()),
                status,
                mesh: shape,
                instances,
                draped,
            });
        }

        // The ballast bed, turned by the cant.
        let rings: Vec<Vec<[f64; 3]>> = samples
            .iter()
            .zip(&kinds)
            .map(|(smp, (rail, sl))| {
                let p = ballast_profile(self.section(rail, sl));
                let turned = rotate_points_about(
                    &p.iter().map(|[y, z]| [y * 1000.0, z * 1000.0]).collect::<Vec<_>>(),
                    cant_angle(smp.cant),
                    cant_pivot(smp.cant),
                );
                turned.iter().map(|[y, z]| smp.point(y / 1000.0, z / 1000.0)).collect()
            })
            .collect();
        let profile = ballast_profile(self.section(DEFAULT_RAIL, DEFAULT_SLEEPER));
        let mesh = Mesh::sweep(&rings, &profile);
        if !mesh.is_empty() {
            self.objects.push(Object {
                id: format!("{id}/ballast"),
                source: id.clone(),
                kind: Kind::Ballast,
                name: format!("{name} Schotterbett"),
                track: Some(id.clone()),
                status,
                mesh,
                instances: vec![],
                draped,
            });
        }
        self.axes.insert(id, axis);
    }

    /// A turnout's sleepers as they are laid (switch/laid.rs): each from end to end, lying on
    /// the tracks it carries — under the rails of the main track and the branch, of the track
    /// before WA, or of one of them behind the ldS, turned by its cant there.
    fn turnout_sleepers(&mut self, l: &Laid) {
        let d = &l.detail;
        let sw = &d["sw"];
        let id = id_of(sw, "switchId");
        let track_of = |port: &str| port_track(sw, port).map(|t| id_of(&json!({ "id": t }), "id"));
        let (Some(main_id), Some(branch_id)) = (track_of(turnout_line_port(sw)), track_of(turnout_diverging_port(sw))) else {
            return;
        };
        let Some((main_track, main_length)) = self.axes.get(&main_id).map(|a| (a.track, a.length)) else {
            return;
        };
        // The superstructure at WA.
        let wa = if port_end(sw, turnout_line_port(sw)) == Some("END") {
            main_length
        } else {
            0.0
        };
        let (rail, sl) = kind_at(main_track, wa);
        let sec = self.section(&rail, &sl);
        let (rh, h, w) = (sec.rail_height / 1000.0, sec.sleeper_height / 1000.0, sec.sleeper_width / 1000.0);
        let main = &self.axes[&main_id];
        let draped = !main.has_heights;
        let before = track_of("A").and_then(|t| self.axes.get(&t).map(|a| (a, port_end(sw, "A") == Some("END"))));
        let branch = self.axes.get(&branch_id);
        let mut mesh = Mesh::default();
        for s in d["sleepers"].as_array().into_iter().flatten() {
            let end = |i: usize| -> Option<([f64; 3], f64)> {
                let e = &s["ends"][i];
                self.frame.place(e[0].as_f64()?, e[1].as_f64()?, 0.0, l.epsg)
            };
            let (Some((p0, k)), Some((p1, _))) = (end(0), end(1)) else { continue };
            // Where it lies on its tracks: the axis there.
            let mut on: Vec<Sample> = Vec::new();
            let station = |key: &str| s[key].as_f64();
            match s["kind"].as_str() {
                Some("before") => {
                    if let (Some((a, at_end)), Some(m)) = (before, station("m")) {
                        on.push(a.at(if at_end { a.length + m } else { -m }));
                    }
                }
                Some("branch") => on.extend(branch.zip(station("branch")).map(|(a, st)| a.at(st))),
                _ => {
                    on.extend(station("main").map(|st| main.at(st)));
                    on.extend(branch.zip(station("branch")).map(|(a, st)| a.at(st)));
                }
            }
            if on.is_empty() {
                continue;
            }
            let along = [p1[0] - p0[0], p1[1] - p0[1]];
            let span = along[0] * along[0] + along[1] * along[1];
            if span.is_nan() || span <= 0.0 {
                continue;
            }
            let t_of = |q: &Sample| ((q.p[0] - p0[0]) * along[0] + (q.p[1] - p0[1]) * along[1]) / span;
            // The top of the rail at its two ends: between the tracks it carries, else
            // its one track's, raised on the left by the cant.
            let z = |t: f64| -> f64 {
                if on.len() == 2 && (t_of(&on[1]) - t_of(&on[0])).abs() > 0.05 {
                    let (t0, t1) = (t_of(&on[0]), t_of(&on[1]));
                    on[0].p[2] + (on[1].p[2] - on[0].p[2]) * (t - t0) / (t1 - t0)
                } else {
                    let q = &on[0];
                    let x = [p0[0] + along[0] * t - q.p[0], p0[1] + along[1] * t - q.p[1]];
                    let left = -x[0] * q.t[1] + x[1] * q.t[0];
                    on.iter().map(|q| q.p[2]).sum::<f64>() / on.len() as f64 + left * q.cant / CANT_BASE
                }
            };
            let (z0, z1) = (z(0.0) - rh * k, z(1.0) - rh * k);
            let len = span.sqrt();
            let u = [along[0] / len, along[1] / len];
            let shape = Mesh::cuboid([-w * k / 2.0, 0.0, -h * k], [w * k / 2.0, 1.0, 0.0]);
            let axes = [[u[1], -u[0], 0.0], [along[0], along[1], z1 - z0], [0.0, 0.0, 1.0]];
            mesh.append(&shape.placed([p0[0], p0[1], z0], axes, 1.0));
        }
        if mesh.is_empty() {
            return;
        }
        let name = text(sw, "name").map(str::to_string).unwrap_or_else(|| id.clone());
        self.objects.push(Object {
            id: format!("{id}/sleepers"),
            source: id.clone(),
            kind: Kind::Sleepers,
            name: format!("Weiche {name} Schwellen"),
            track: Some(main_id),
            status: status_of(sw),
            mesh,
            instances: vec![],
            draped,
        });
    }

    /// A body swept along a stretch of a track, its profile (y right, z up [m]) not turned by the cant.
    #[allow(clippy::too_many_arguments)]
    fn along(
        &mut self,
        o: &Value,
        collection: &'static str,
        kind: Kind,
        name: String,
        track: &str,
        from: f64,
        to: f64,
        profile: &[[f64; 2]],
        status: &'static str,
    ) {
        let id = id_of(o, "id");
        let Some(axis) = self.axes.get(track) else {
            self.note(collection, id, "no_track");
            return;
        };
        let draped = !axis.has_heights;
        let run = axis.between(from, to);
        let rings: Vec<Vec<[f64; 3]>> = run.iter().map(|smp| profile.iter().map(|[y, z]| smp.point(*y, *z)).collect()).collect();
        let mesh = Mesh::sweep(&rings, profile);
        if mesh.is_empty() {
            self.note(collection, id, "no_extent");
            return;
        }
        self.objects.push(Object {
            id: id.clone(),
            source: id,
            kind,
            name,
            track: Some(track.to_string()),
            status,
            mesh,
            instances: vec![],
            draped,
        });
    }

    /// A shape (x along, y left, z up [m]) standing at a place beside a track, upright.
    #[allow(clippy::too_many_arguments)]
    fn standing(
        &mut self,
        o: &Value,
        collection: &'static str,
        kind: Kind,
        name: String,
        track: &str,
        station: f64,
        offset: f64,
        shape: Mesh,
        status: &'static str,
    ) {
        let id = id_of(o, "id");
        let Some(axis) = self.axes.get(track) else {
            self.note(collection, id, "no_track");
            return;
        };
        let smp = axis.at(station);
        let at = smp.point(offset, 0.0);
        let mesh = shape.placed(at, smp.axes(0.0), smp.k);
        let draped = !axis.has_heights;
        self.objects.push(Object {
            id: id.clone(),
            source: id,
            kind,
            name,
            track: Some(track.to_string()),
            status,
            mesh,
            instances: vec![],
            draped,
        });
    }
}

/// A sleeper's place at a sample: about the axis, turned by the cant about the low rail.
fn tilted(smp: &Sample) -> Instance {
    let angle = cant_angle(smp.cant);
    let pivot = cant_pivot(smp.cant);
    let [y, z] = rotate_point([-pivot[0], 0.0], angle);
    let at = smp.point((pivot[0] + y) / 1000.0, z / 1000.0);
    Instance {
        at,
        axes: smp.axes(angle),
        k: smp.k,
    }
}

/// How deep the ballast's bottom lies under the top of the rail [m].
fn ballast_depth(sec: &Section) -> f64 {
    (sec.rail_height + sec.sleeper_height) / 1000.0 + BALLAST_DEPTH
}

/// The ballast's profile (y right, z up [m]) under a section.
fn ballast_profile(sec: &Section) -> Vec<[f64; 2]> {
    let top_w = sec.sleeper_length / 2000.0 + BALLAST_SHOULDER;
    // The ballast ends at the sleepers' underside: they lie on it, whole.
    let top = -(sec.rail_height + sec.sleeper_height) / 1000.0;
    let bottom = -(sec.rail_height + sec.sleeper_height) / 1000.0 - BALLAST_DEPTH;
    let bottom_w = top_w + BALLAST_SLOPE * (top - bottom);
    vec![[-top_w, top], [top_w, top], [bottom_w, bottom], [-bottom_w, bottom]]
}

/// A signal: its post and its screen, at its foot.
fn signal_shape() -> Mesh {
    let mut m = Mesh::cuboid([-0.08, -0.08, -0.5], [0.08, 0.08, 4.4]);
    m.append(&Mesh::cuboid([-0.18, -0.3, 3.0], [-0.08, 0.3, 4.4]));
    m
}

/// A catenary mast with its cantilever towards the track (`toward` +1 left, −1 right, 0 none).
fn mast_shape(offset: f64, toward: f64) -> Mesh {
    let mut m = Mesh::cuboid([-0.15, -0.15, -1.0], [0.15, 0.15, MAST_HEIGHT]);
    if toward != 0.0 {
        // The arm out to a little beyond the axis, the dropper down from it over the axis.
        let reach = offset.abs() + 0.3;
        let (a, b) = if toward > 0.0 { (0.0, reach) } else { (-reach, 0.0) };
        m.append(&Mesh::cuboid([-0.05, a, CANTILEVER_HEIGHT - 0.05], [0.05, b, CANTILEVER_HEIGHT + 0.05]));
        let over = toward * offset.abs();
        m.append(&Mesh::cuboid([-0.03, over - 0.03, WIRE_HEIGHT], [0.03, over + 0.03, CANTILEVER_HEIGHT]));
    }
    m
}

/// The record a project or document is.
pub(crate) fn record_of(project: &Value) -> Result<std::borrow::Cow<'_, Value>, String> {
    if text(project, "format") == Some("infra-data") {
        return rail_across_doc::door::from_document(project)
            .map(std::borrow::Cow::Owned)
            .map_err(|e| format!("model3d: not a project: {e:?}"));
    }
    if !project.is_object() {
        return Err("model3d: not a project".into());
    }
    Ok(std::borrow::Cow::Borrowed(project))
}

/// The model of a project (a record or an infra-data document). `options`:
/// `{ day?, domains?: { signalling?, electrification? } }`.
pub fn model_scene(project: &Value, options: &Value, kind: FrameKind) -> Result<Scene, String> {
    let record = record_of(project)?;
    let record: &Value = &record;
    let day = text(options, "day");
    let given = options.get("domains").unwrap_or(&Value::Null);
    // What stands that day: without a day, the record's own lists, not copied.
    let standing = |key: &str| -> std::borrow::Cow<'_, [Value]> {
        let all = list(record, key);
        if day.is_none() {
            std::borrow::Cow::Borrowed(all)
        } else {
            std::borrow::Cow::Owned(all.iter().filter(|o| stands(o, day)).cloned().collect())
        }
    };
    let owned = standing("tracks");
    let switches = standing("switches");
    let tracks: Vec<&Value> = owned.iter().collect();

    // The frame: around the tracks' starts.
    let starts: Vec<(f64, f64, i64)> = tracks
        .iter()
        .filter_map(|t| {
            let epsg = num(t, "epsg")? as i64;
            let p = list(t, "elements").first()?.get("startNode")?;
            Some((p.get(0)?.as_f64()?, p.get(1)?.as_f64()?, epsg))
        })
        .collect();
    let (epsg, origin) = plane_origin(&starts).ok_or("model3d: the project has no track in a plane")?;
    let frame = match kind {
        FrameKind::At { epsg, origin } => Frame::Plane { epsg, origin },
        FrameKind::Plane => Frame::Plane {
            epsg,
            origin: [origin[0], origin[1], 0.0],
        },
        FrameKind::Map => Frame::mercator_at(origin[0], origin[1], epsg).ok_or("model3d: the project's plane is not known")?,
    };

    let couplings = switch_couplings(
        &owned,
        &switches,
        &SleeperOptions {
            form_of: &catalogue_form,
            rail: None,
            lds_unknown: None,
        },
    );
    let mut b = Builder {
        frame,
        objects: vec![],
        notes: vec![],
        corridors: vec![],
        axes: BTreeMap::new(),
        sections: BTreeMap::new(),
    };
    // The turnouts' sleepers as Weiche im Detail lays them, none twice (switch/laid.rs); there a track has none of its own.
    let laid = laid_turnouts(&owned, &switches, &catalogue_form);
    let mut covered: BTreeMap<&str, Vec<(f64, f64)>> = BTreeMap::new();
    for l in &laid {
        for (track, from, to) in &l.covers {
            covered.entry(track.as_str()).or_default().push((*from, *to));
        }
    }
    let mut parts = Vec::new();
    for &t in &tracks {
        let status = status_of(t);
        let own = covered.get(id_of(t, "id").as_str()).map(Vec::as_slice).unwrap_or(&[]);
        b.track_body(t, &couplings, own, &joined_heights(&owned, &switches, t), status);
        let id = id_of(t, "id");
        if let Some(axis) = b.axes.get(&id) {
            let points = axis.samples.iter().map(|s| s.p).collect();
            parts.push(TrackPart {
                name: text(t, "name").unwrap_or(&id).to_string(),
                status,
                axis: points,
                has_heights: axis.has_heights,
                id,
            });
        }
    }

    for l in &laid {
        b.turnout_sleepers(l);
    }

    // Platforms: their profile from the edge to the back, not turned by the cant.
    for p in list(record, "platforms").iter().filter(|p| stands(p, day)) {
        let Some((track, from, to, _)) = range(p) else { continue };
        let (rail, sl) = b
            .axes
            .get(&track)
            .map(|a| kind_at(a.track, (from + to) / 2.0))
            .unwrap_or_else(|| (DEFAULT_RAIL.into(), DEFAULT_SLEEPER.into()));
        let mut profile: Vec<[f64; 2]> = platform_section(p, Some(&rail), Some(&sl))
            .iter()
            .map(|[y, z]| [y / 1000.0, z / 1000.0])
            .collect();
        profile.pop();
        let name = text(p, "name").map(str::to_string).unwrap_or_else(|| "Bahnsteig".into());
        b.along(p, "platforms", Kind::Platform, name, &track, from, to, &profile, status_of(p));
    }

    // Buffer stops at the ends of their tracks.
    for m in list(record, "endMarks")
        .iter()
        .filter(|m| stands(m, day) && text(m, "kind") == Some("buffer_stop"))
    {
        let at = m.get("at").filter(|a| a.is_object()).unwrap_or(m);
        let track = id_of(at, "trackId");
        let Some(len) = b.axes.get(&track).map(|a| a.length) else {
            b.note("endMarks", id_of(m, "id"), "no_track");
            continue;
        };
        let station = if text(at, "endpoint") == Some("BEGIN") {
            0.6f64.min(len / 2.0)
        } else {
            (len - 0.6).max(len / 2.0)
        };
        let shape = Mesh::cuboid([-0.5, -1.0, -0.2], [0.5, 1.0, 1.0]);
        let name = text(m, "name").map(str::to_string).unwrap_or_else(|| "Prellbock".into());
        b.standing(m, "endMarks", Kind::BufferStop, name, &track, station, 0.0, shape, status_of(m));
    }

    // Signals: the real ones, beside their track.
    for s in domain_list(record, given, "signalling", "signals").iter().filter(|s| stands(s, day)) {
        if text(s, "kind") == Some("virtual") {
            continue;
        }
        let Some((track, station, offset)) = s.get("at").and_then(|a| location(a, SIGNAL_OFFSET)) else {
            b.note("signals", id_of(s, "id"), "no_track");
            continue;
        };
        let name = text(s, "name").map(|n| format!("Signal {n}")).unwrap_or_else(|| "Signal".into());
        b.standing(s, "signals", Kind::Signal, name, &track, station, offset, signal_shape(), status_of(s));
    }

    // The catenary: masts with their cantilevers, the contact wires between their suspension points.
    for m in domain_list(record, given, "electrification", "masts").iter().filter(|m| stands(m, day)) {
        let Some((track, station, offset)) = m.get("at").and_then(|a| location(a, MAST_OFFSET)) else {
            b.note("masts", id_of(m, "id"), "no_track");
            continue;
        };
        let toward = match text(m, "kind") {
            Some("portal") | Some("headspan") => 0.0,
            // A mast right of the track reaches left to it.
            _ => offset.signum(),
        };
        let name = text(m, "name").map(|n| format!("Mast {n}")).unwrap_or_else(|| "Mast".into());
        b.standing(m, "masts", Kind::Mast, name, &track, station, offset, mast_shape(offset, toward), status_of(m));
    }
    let wires = domain_list(record, given, "electrification", "contactWires");
    // (wire, track) → its suspension points: (station, stagger, height).
    type Points = Vec<(f64, f64, f64)>;
    let mut runs: BTreeMap<(String, String), Points> = BTreeMap::new();
    for p in domain_list(record, given, "electrification", "suspensionPoints")
        .iter()
        .filter(|p| stands(p, day))
    {
        let Some(at) = p.get("at") else { continue };
        let (Some(station), track) = (num(at, "station"), id_of(at, "trackId")) else {
            continue;
        };
        runs.entry((id_of(p, "contactWireId"), track))
            .or_default()
            .push((station, num(p, "stagger").unwrap_or(0.0), num(p, "height").unwrap_or(WIRE_HEIGHT)));
    }
    for ((wire, track), mut points) in runs {
        let w = wires.iter().find(|w| id_of(w, "id") == wire);
        if w.is_some_and(|w| !stands(w, day)) {
            continue;
        }
        let Some(axis) = b.axes.get(&track) else {
            b.note("contactWires", wire, "no_track");
            continue;
        };
        points.sort_by(|a, b| a.0.total_cmp(&b.0));
        let line: Vec<[f64; 3]> = points.iter().map(|&(s, stagger, h)| axis.at(s).point(stagger, h)).collect();
        let mesh = Mesh::tube(&line, WIRE_WIDTH * axis.samples[0].k);
        if mesh.is_empty() {
            continue;
        }
        let name = w
            .and_then(|w| text(w, "name"))
            .map(|n| format!("Fahrdraht {n}"))
            .unwrap_or_else(|| "Fahrdraht".into());
        let draped = !axis.has_heights;
        b.objects.push(Object {
            id: format!("{wire}/{track}"),
            source: wire,
            kind: Kind::ContactWire,
            name,
            track: Some(track),
            status: w.map(status_of).unwrap_or("existing"),
            mesh,
            instances: vec![],
            draped,
        });
    }

    // Civil structures along their tracks.
    for (collection, kind, label, thick, bottom) in [
        ("noiseBarriers", Kind::NoiseBarrier, "Lärmschutzwand", 0.2, -1.0),
        ("retainingWalls", Kind::RetainingWall, "Stützwand", 0.5, -FORMATION - 0.5),
    ] {
        for o in list(record, collection).iter().filter(|o| stands(o, day)) {
            let Some((track, from, to, side)) = range(o) else { continue };
            let offset = num(o, "offset").unwrap_or(4.0);
            let height = num(o, "height").unwrap_or(2.0);
            let top = if kind == Kind::NoiseBarrier { height } else { -FORMATION + height };
            let (y0, y1) = (side * offset, side * (offset + thick));
            let profile = [[y0.min(y1), bottom], [y0.max(y1), bottom], [y0.max(y1), top], [y0.min(y1), top]];
            let name = text(o, "name").map(str::to_string).unwrap_or_else(|| label.into());
            b.along(o, collection, kind, name, &track, from, to, &profile, status_of(o));
        }
    }
    for o in list(record, "bridges").iter().filter(|o| stands(o, day)) {
        let Some((track, from, to, _)) = range(o) else { continue };
        let profile = [[-4.0, -FORMATION - 1.2], [4.0, -FORMATION - 1.2], [4.0, -FORMATION], [-4.0, -FORMATION]];
        let name = text(o, "name").map(str::to_string).unwrap_or_else(|| "Brücke".into());
        b.along(o, "bridges", Kind::BridgeDeck, name, &track, from, to, &profile, status_of(o));
    }

    Ok(Scene {
        frame: b.frame,
        tracks: parts,
        objects: b.objects,
        notes: b.notes,
        corridors: b.corridors,
        title: text(record, "title").unwrap_or("Rail-Across").to_string(),
    })
}

fn f32s(values: impl Iterator<Item = f64>) -> String {
    let bytes: Vec<u8> = values.flat_map(|v| (v as f32).to_le_bytes()).collect();
    base64::encode(&bytes)
}

fn u32s(values: impl Iterator<Item = u32>) -> String {
    let bytes: Vec<u8> = values.flat_map(u32::to_le_bytes).collect();
    base64::encode(&bytes)
}

/// The model for the map: in Web Mercator around the project, `origin` its
/// longitude and latitude; each object's positions (x east, y north, z up, in
/// metres as at the origin's latitude), triangles and, for one shape placed
/// many times, its instances (13 numbers each: place, the three axes, scale),
/// all as little-endian Float32/Uint32 in Base64; and per track with a
/// gradient its corridor, where the terrain gives way to it (4 numbers per
/// sample: x, y, the ballast's bottom [m], half the width).
///
/// With `options.plane` (`{ epsg, origin: [e, n, z] }`) the model is in that
/// plane instead, in metres from its origin (x east, y north, z up) — a 3D
/// view's own frame —, and says so as `plane` in place of `origin`.
pub fn scene_json(project: &Value, options: &Value) -> Result<Value, String> {
    let given = options.get("plane").and_then(|p| {
        let epsg = num(p, "epsg")? as i64;
        let o = p.get("origin")?.as_array()?;
        let at = |i: usize| o.get(i).and_then(Value::as_f64).unwrap_or(0.0);
        Some(FrameKind::At {
            epsg,
            origin: [at(0), at(1), at(2)],
        })
    });
    let scene = model_scene(project, options, given.unwrap_or(FrameKind::Map))?;
    let place = match scene.frame {
        Frame::Mercator { lng, lat, .. } => ("origin", json!({ "lng": lng, "lat": lat })),
        Frame::Plane { epsg, origin } => ("plane", json!({ "epsg": epsg, "origin": origin })),
    };
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    let objects: Vec<Value> = scene
        .objects
        .iter()
        .map(|o| {
            // A turnout's sleepers are one mesh, each sleeper a box of 12 triangles.
            let pieces = match (o.instances.len(), o.kind) {
                (0, Kind::Sleepers) => o.mesh.triangles.len() / 12,
                (n, _) => n.max(1),
            };
            *counts.entry(o.kind.key()).or_default() += pieces;
            let mut v = json!({
                "id": o.id, "source": o.source, "kind": o.kind.key(), "name": o.name, "track": o.track,
                "status": o.status, "draped": o.draped, "color": o.kind.color(),
                "positions": f32s(o.mesh.positions.iter().flatten().copied()),
                "indices": u32s(o.mesh.triangles.iter().flatten().copied()),
            });
            if !o.instances.is_empty() {
                v["instances"] = json!(f32s(o.instances.iter().flat_map(|i| {
                    let mut row = i.at.to_vec();
                    for a in &i.axes {
                        row.extend_from_slice(a);
                    }
                    row.push(i.k);
                    row
                })));
            }
            v
        })
        .collect();
    Ok(json!({
        place.0: place.1,
        "objects": objects,
        "counts": counts,
        "notes": scene.notes.iter().map(Note::to_json).collect::<Vec<_>>(),
        "corridors": scene.corridors.iter().map(|c| json!({ "track": c.track, "points": f32s(c.points.iter().flatten().copied()) })).collect::<Vec<_>>(),
    }))
}
