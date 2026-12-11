// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The heights of a crossover's turnout area worked out anew (decision 0021,
//! *Weichenbereich bearbeiten*).
//!
//! A crossover is two turnouts whose branches are one track — the connection.
//! With it come four more tracks: at each turnout the track before WA and the
//! main route after it; the two of a turnout are one line through it. On each
//! of those four tracks a boundary is picked; beyond it nothing changes, at it
//! height and angle stay. Between the boundaries the gradient points go and the
//! heights are worked out anew in three steps:
//!
//! 1. **The turnouts' plane.** The main route lies straight from WA to the ldS —
//!    its sleepers carry the branch, which takes its heights from them, the cant
//!    included. A variant says how high each turnout lies at the ldS and at WA
//!    against the heights as they are (the existing axis, where one is handed
//!    in); the planes hold that as near as the conditions let them. What a
//!    variant leaves open, the plane nearest the heights at each ldS and some
//!    11 m before it towards WA, on both main routes, decides. Whether the
//!    turnouts are raised or lowered no more than asked judges the variant.
//! 2. **The connection.** At each ldS it runs on with the gradient its turnout's
//!    plane gives it — no change there. Between the two ldS how far they lie
//!    apart decides: less than 5 m, or overlapping, and both turnouts lie in one
//!    plane, all three tracks coupled; 5 m and more, a change between them below
//!    1 ‰, needing no curve (HP.AR.01); 20 m and more, a change with its curve at
//!    the connection's Regelwert, within the two ldS.
//! 3. **The approaches.** On each of the four tracks from the boundary to the
//!    turnout (WA, on the main route the ldS) new points join the gradient as it
//!    runs at the boundary to the turnout's plane: no more than asked for, each
//!    changing the gradient no more than asked for, its curve at the Regelwert
//!    where it lies, out of a stretch that asks for more, beside the next
//!    one's and out of the turnout (HP.AR.02–HP.AR.06); of those the heights
//!    nearest those as they are (the existing axis, where one is handed in).
//!
//! Each crossover is worked out by itself: a boundary on each of its four tracks,
//! on one it shares with another crossover no further than before that one's
//! turnout (`room_on`), whose heights stay. An approach too short for two new
//! points — the short track between two toes — meets its boundary in the planes
//! (`bound_link`): halfway, the change as small as its length asks; a longer one
//! once it finds no room between plane and boundary.
//!
//! Asked (`Ask::together`), crossovers that share a track — the main route of one
//! turnout and another's, the short track between two toes — are worked out as one area (`crossover_group`):
//! the planes of all their turnouts together, a shared track without a boundary,
//! its approach from one turnout's plane to the other's. Across a shared track
//! two planes meet as the two ldS of a crossover do — halfway, the change as small
//! as its length asks —, from the first where it is short, else once its approach
//! finds no room between planes worked out apart.
//!
//! Where no plane keeps the lifts and it is allowed (`Ask::bend`), the gradient
//! may change in a turnout: one point on the main route halfway between WA and
//! the ldS — before the other turnout's ldS where the two overlap —, its curve
//! within them (HP.AR.06, a warning). The turnout lies in its plane from there to
//! the ldS, towards WA as the change gives it, held to its lift curve and all; the
//! connection takes the change sleeper by sleeper — the main route's height and
//! what the cant adds —, the approach before WA joins the gradient there.
//!
//! The area is worked out in 1000 variants: 50 base variants, each its own
//! height of the turnouts at the ldS — the first left to the search, the others
//! above or below the heights as they are by none or from 1 mm to as much as is
//! asked —, and of each 20 variants, each its own height of the turnouts at WA —
//! the first left to the search, the others drawn the same way —, where a change
//! in the turnouts is allowed every height once with one from the first.
//! The search is not held to the lifts asked; they judge it. Every variant's
//! planes come first — the cheap step; they say how far the turnouts are lifted,
//! and so whether the variant keeps the lifts asked, and how far it deviates at
//! least. Of those that keep them, the 30 most promising, no two alike, are
//! worked out whole, and the three best handed back, the best first
//! (`turnout_area_planes`, `next_variants`, `turnout_area_variant`,
//! `best_variants`). Where none keeps them, what the variant that came nearest
//! needed is said.
//!
//! Each step is a convex problem with linear conditions, solved by SLSQP.

use rail_across_js::{get, js_round, js_string, number, strict_eq};
use rail_across_track::cross_section::{RUNNING_CIRCLE_DISTANCE, section_at_station};
use rail_across_track::heights::gradient_at;
use rail_across_track::joints::end_angle;
use rail_across_track::switch_model::{is_link_switch, is_stage_link, port_end, port_track, turnout_diverging_port, turnout_line_port};
use serde_json::{Value, json};

use crate::gradient::coupling_of;
use crate::sleepers::{SleeperOptions, sleeper_offsets, sleeper_through};

/// The least distance between two new points to begin with [m]: room for two curves of the minimum length
/// (HP.AR.02) and the tangents of the gradient changes beside it.
const MIN_SPACING: f64 = 40.0;
/// What two curves beside each other need beyond their tangents' share of the gradient change [m]: a curve is at
/// least 20 m long, its tangent at most `R·|Δs|/2 + 10`.
const CURVE_ROOM: f64 = 20.0;
/// A new point's radius is rounded up to a full this much when it is written (regularVerticalRadius) [m]: its curve
/// is reckoned with it.
const RADIUS_STEP: f64 = 100.0;
/// …and its length, at least 20 m, rounded with it: a little more room beside it [m].
const ROUND_ROOM: f64 = 0.5;
/// How far from the boundary, the turnout and each other the knots are put to begin with [m]: half a curve of the
/// least length (HP.AR.02) and a little.
const PAD: f64 = CURVE_ROOM / 2.0 + ROUND_ROOM;
/// How often the heights are read for the distance [m].
const SAMPLE: f64 = 2.0;
/// How often a turnout's lift is held to its limit [m].
const LIFT_SAMPLE: f64 = 1.0;
/// The weight of the gradient changes beside the heights' distance.
const SMOOTH: f64 = 10.0;
/// How far the solution may break a condition and still count [m or 1].
const SLACK: f64 = 1e-6;
/// What an equality is held to [m or 1].
const EQ: f64 = 2e-5;
const MAX_EVALS: usize = 3000;
/// A gradient change smaller than this is no change worth a point: let go and solved again [1].
const MIN_CHANGE: f64 = 0.0001;
/// How often knots are let go and the rest solved again.
const ROUNDS: usize = 6;
/// How often the planes are solved again with the curves of the changes in the turnouts held to the lift.
const CURVE_PASSES: usize = 4;
/// The least length of a vertical curve (HP.AR.02) [m]: a new point's curve is the Regelwert or as much more as
/// that asks — a little more, for the heights are rounded.
const MIN_CURVE: f64 = 20.2;
/// A gradient change below this needs no curve (HP.AR.01) [1].
const FREE_CHANGE: f64 = 0.001;
/// …held a little below it.
const FREE_HELD: f64 = 0.000_99;
/// The largest vertical radius (HP.AR.03) [m].
const MAX_RADIUS: f64 = 25000.0;
/// The two ldS at least this far apart: a gradient change between them without a curve [m].
const APART_FREE: f64 = 5.0;
/// …at least this far: a change with its curve between them [m].
const APART_CURVE: f64 = 20.0;
/// How far a knot is moved to try whether it lies better there, coarse to fine [m].
const REFINE_STEPS: [f64; 4] = [8.0, 4.0, 2.0, 1.0];
/// A shared track shorter than this couples the two planes across it from the first [m]: an approach finds too
/// little room on it for two curves and a stretch between.
const COUPLE_BELOW: f64 = 2.0 * MIN_SPACING + 2.0 * PAD;
/// A turnout's lift where none is to hold: to say how much would be needed [m].
const NO_LIMIT: f64 = 10.0;

fn heights(track: &Value) -> &[Value] {
    get(track, "heights").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn length_of(track: &Value) -> f64 {
    track
        .get("elements")
        .and_then(Value::as_array)
        .map(|es| es.iter().map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0)).sum())
        .unwrap_or(0.0)
}

fn station_of(p: &Value) -> f64 {
    get(p, "station").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn z_of(p: &Value) -> Option<f64> {
    get(p, "z").and_then(Value::as_f64)
}

/// The height of a gradient's tangents at a station: straight between its points, their curves left out.
fn tangent_at(h: &[Value], s: f64) -> Option<f64> {
    let i = h.iter().position(|p| station_of(p) >= s - 1e-9)?;
    if i == 0 {
        return if (station_of(&h[0]) - s).abs() < 1e-6 { z_of(&h[0]) } else { None };
    }
    let (a, b) = (&h[i - 1], &h[i]);
    let (sa, sb) = (station_of(a), station_of(b));
    let (za, zb) = (z_of(a)?, z_of(b)?);
    Some(if sb - sa > 1e-9 { za + (zb - za) * (s - sa) / (sb - sa) } else { zb })
}

/// The gradient of a gradient's tangent at a station, along the stations: of the stretch ahead of it (`ahead`) or
/// the one behind.
fn tangent_slope(h: &[Value], s: f64, ahead: bool) -> Option<f64> {
    let i = if ahead {
        h.iter().rposition(|p| station_of(p) <= s + 1e-9)?
    } else {
        h.iter().position(|p| station_of(p) >= s - 1e-9)?.checked_sub(1)?
    };
    let (a, b) = (h.get(i)?, h.get(i + 1)?);
    let ds = station_of(b) - station_of(a);
    (ds > 1e-9).then_some((z_of(b)? - z_of(a)?) / ds)
}

/// A gradient's points between its ends, each as (station, its gradient change along the stations, its curve's
/// radius — 0 for a point without one).
fn points_of(h: &[Value]) -> Vec<(f64, f64, f64)> {
    let z = |p: &Value| z_of(p).unwrap_or(f64::NAN);
    (1..h.len().saturating_sub(1))
        .filter_map(|i| {
            let rv = get(&h[i], "rv").and_then(Value::as_f64).filter(|r| *r > 0.0).unwrap_or(0.0);
            let (s0, s1, s2) = (station_of(&h[i - 1]), station_of(&h[i]), station_of(&h[i + 1]));
            let change = (z(&h[i + 1]) - z(&h[i])) / (s2 - s1) - (z(&h[i]) - z(&h[i - 1])) / (s1 - s0);
            change.is_finite().then_some((s1, change, rv))
        })
        .collect()
}

fn round_height(z: f64) -> f64 {
    js_round(z * 10000.0) / 10000.0
}

fn round_station(s: f64) -> f64 {
    js_round(s * 1e6) / 1e6
}

fn is_turnout(sw: &Value) -> bool {
    !is_link_switch(sw) && !is_stage_link(sw) && !matches!(get(sw, "kind").and_then(Value::as_str), Some("crossing" | "single_slip" | "double_slip"))
}

/// A value affine in the variables: `c·v + k`.
#[derive(Clone, Debug)]
struct Aff {
    c: Vec<f64>,
    k: f64,
}

impl Aff {
    fn konst(n: usize, k: f64) -> Aff {
        Aff { c: vec![0.0; n], k }
    }
    fn var(n: usize, i: usize, k: f64) -> Aff {
        let mut c = vec![0.0; n];
        c[i] = 1.0;
        Aff { c, k }
    }
    fn lin(&self, f: f64, o: &Aff, g: f64) -> Aff {
        Aff {
            c: self.c.iter().zip(&o.c).map(|(a, b)| f * a + g * b).collect(),
            k: f * self.k + g * o.k,
        }
    }
    fn minus(&self, o: &Aff) -> Aff {
        self.lin(1.0, o, -1.0)
    }
    fn plus(&self, k: f64) -> Aff {
        Aff {
            c: self.c.clone(),
            k: self.k + k,
        }
    }
    fn times(&self, f: f64) -> Aff {
        Aff {
            c: self.c.iter().map(|a| a * f).collect(),
            k: self.k * f,
        }
    }
    fn at(&self, v: &[f64]) -> f64 {
        self.c.iter().zip(v).map(|(a, b)| a * b).sum::<f64>() + self.k
    }
}

/// A function SLSQP reads: its value at the variables, its gradient written where asked.
type Fun = dyn Fn(&[f64], Option<&mut [f64]>, &mut ()) -> f64;

/// A condition `a ≤ 0`, and what kind it is.
struct Cond {
    a: Aff,
    kind: &'static str,
}

/// `|a| ≤ limit`.
/// `a` no more than `up` above zero and no more than `down` below it.
fn within(a: &Aff, up: f64, down: f64, kind: &'static str, conds: &mut Vec<Cond>) {
    conds.push(Cond { a: a.plus(-up), kind });
    conds.push(Cond {
        a: a.times(-1.0).plus(-down),
        kind,
    });
}

fn both(a: &Aff, limit: f64, kind: &'static str, conds: &mut Vec<Cond>) {
    conds.push(Cond { a: a.plus(-limit), kind });
    conds.push(Cond {
        a: a.times(-1.0).plus(-limit),
        kind,
    });
}

/// The tangents of one or two curves (each: the gradient change, half its radius) within `room`.
fn curves(terms: &[(Aff, f64)], room: f64, conds: &mut Vec<Cond>) {
    let signs: &[(f64, f64)] = if terms.len() > 1 {
        &[(1.0, 1.0), (1.0, -1.0), (-1.0, 1.0), (-1.0, -1.0)]
    } else {
        &[(1.0, 0.0), (-1.0, 0.0)]
    };
    for &(s1, s2) in signs {
        let a = terms[0].0.times(s1 * terms[0].1);
        let a = if terms.len() > 1 { a.lin(1.0, &terms[1].0, s2 * terms[1].1) } else { a };
        conds.push(Cond {
            a: a.plus(-room),
            kind: "curves",
        });
    }
}

/// A knot's curve (its gradient change, half its radius) within `room` on one side: its tangent `R·|Δs|/2`, and
/// at least half the least length of a curve (HP.AR.02) — where that does not fit, a change too small to need one
/// (HP.AR.01), and none where there is no room at all.
fn single(term: &(Aff, f64), room: f64, conds: &mut Vec<Cond>) {
    if room < ROUND_ROOM {
        both(&term.0, 0.0, "curves", conds);
        return;
    }
    curves(std::slice::from_ref(term), room - ROUND_ROOM, conds);
    if room < MIN_CURVE / 2.0 + ROUND_ROOM {
        both(&term.0, FREE_HELD, "curves", conds);
    }
}

/// Two knots' curves beside each other `spacing` apart: their tangents together within it, each beside the other's
/// least length — where that does not fit, a change too small to need a curve.
fn pair(a: &(Aff, f64), b: &(Aff, f64), spacing: f64, conds: &mut Vec<Cond>) {
    curves(&[a.clone(), b.clone()], spacing - ROUND_ROOM, conds);
    for t in [a, b] {
        single(t, spacing - MIN_CURVE / 2.0, conds);
    }
}

/// The variables nearest the objective (squares, weighted) that keep the conditions, and how SLSQP ended.
fn minimize(n: usize, objective: &[(Aff, f64)], conds: &[Cond]) -> (Vec<f64>, String) {
    if n == 0 {
        return (Vec::new(), String::new());
    }
    let f = |x: &[f64], grad: Option<&mut [f64]>, _: &mut ()| {
        let mut total = 0.0;
        let mut g = vec![0.0; x.len()];
        for (a, w) in objective {
            let e = a.at(x);
            total += w * e * e;
            for (gi, ci) in g.iter_mut().zip(&a.c) {
                *gi += 2.0 * w * e * ci;
            }
        }
        if let Some(out) = grad {
            out.copy_from_slice(&g);
        }
        total
    };
    // Each condition scaled to a unit gradient: the same set, kinds of very different size made alike.
    let fns: Vec<Box<Fun>> = conds
        .iter()
        .filter(|c| c.a.c.iter().any(|x| *x != 0.0))
        .map(|c| {
            let norm = c.a.c.iter().map(|x| x * x).sum::<f64>().sqrt();
            let a = c.a.times(1.0 / norm);
            Box::new(move |x: &[f64], grad: Option<&mut [f64]>, _: &mut ()| {
                if let Some(out) = grad {
                    out.copy_from_slice(&a.c);
                }
                a.at(x)
            }) as Box<Fun>
        })
        .collect();
    let cons: Vec<&Fun> = fns.iter().map(|b| b.as_ref()).collect();
    let bounds = vec![(-NO_LIMIT, NO_LIMIT); n];
    let tol = slsqp::StopTols {
        ftol_abs: 1e-14,
        xtol_abs: vec![1e-8; n],
        ..Default::default()
    };
    match slsqp::minimize(f, &vec![0.0; n], &bounds, &cons, (), MAX_EVALS, Some(tol)) {
        Ok((st, x, _)) => (x, format!("{st:?}")),
        Err((st, x, _)) => (x, format!("{st:?}")),
    }
}

/// What a solution breaks: per kind of condition, by how much at the worst.
type Broken = Vec<(&'static str, f64)>;

/// What the solution breaks, by kind: the worst of each.
fn broken(conds: &[Cond], v: &[f64]) -> Broken {
    let mut out: Broken = Vec::new();
    for c in conds {
        let e = c.a.at(v);
        if e > SLACK || !e.is_finite() {
            match out.iter_mut().find(|b| b.0 == c.kind) {
                Some(b) => b.1 = b.1.max(e),
                None => out.push((c.kind, e)),
            }
        }
    }
    out
}

fn broken_json(b: &[(&'static str, f64)]) -> Value {
    Value::Array(b.iter().map(|(k, e)| json!({ "kind": k, "by": number(*e) })).collect())
}

/// One side of a turnout's line: a track, which of its ends lies at WA, its length, the boundary picked on it, the
/// heights to keep near (the existing axis' where handed in: (from WA, z)), the Regelwert along it (from WA: near,
/// far, radius) and the one of the whole track.
struct Side {
    track: Value,
    node_at_end: bool,
    length: f64,
    /// How far from WA the boundary may lie: before another turnout's area on the track (`room_on`).
    room: f64,
    boundary: f64,
    refs: Vec<(f64, f64)>,
    spans: Vec<(f64, f64, f64)>,
    radius: f64,
}

impl Side {
    fn id(&self) -> String {
        js_string(self.track.get("id"))
    }
    /// The track's station at `d` metres from WA.
    fn station(&self, d: f64) -> f64 {
        if self.node_at_end { self.length - d } else { d }
    }
    /// How far from WA a station lies.
    fn distance(&self, s: f64) -> f64 {
        if self.node_at_end { self.length - s } else { s }
    }
    /// How far from WA the boundary lies.
    fn reach(&self) -> f64 {
        self.distance(self.boundary)
    }
    /// The height as it is, `d` from WA.
    fn now(&self, d: f64) -> f64 {
        gradient_at(heights(&self.track), self.station(d)).unwrap_or(f64::NAN)
    }
    /// The height to keep near, `d` from WA: the existing axis' where it reaches, else the gradient as it is.
    fn reference(&self, d: f64) -> f64 {
        let r = &self.refs;
        if r.len() < 2 || d < r[0].0 - 1e-6 || d > r[r.len() - 1].0 + 1e-6 {
            return self.now(d);
        }
        let i = r.iter().position(|p| p.0 >= d).unwrap_or(r.len() - 1).max(1);
        let (a, b) = (r[i - 1], r[i]);
        if b.0 - a.0 < 1e-9 { b.1 } else { a.1 + (b.1 - a.1) * (d - a.0) / (b.0 - a.0) }
    }
    /// The radius of a new point's curve `d` from WA: the Regelwert there (the larger where two stretches meet), else
    /// the track's.
    fn radius_at(&self, d: f64) -> f64 {
        self.spans
            .iter()
            .filter(|&&(a, b, _)| a - 1e-6 <= d && d <= b + 1e-6)
            .map(|&(_, _, r)| r)
            .fold(None, |m: Option<f64>, r| Some(m.map_or(r, |m| m.max(r))))
            .unwrap_or(self.radius)
    }
    /// How far from `d` the nearest stretch lies that asks for a larger radius than `r` (infinite where none does).
    fn clear_of_faster(&self, d: f64, r: f64) -> f64 {
        self.spans
            .iter()
            .filter(|&&(_, _, q)| q > r + 1e-6)
            .map(|&(a, b, _)| {
                if d < a {
                    a - d
                } else if d > b {
                    d - b
                } else {
                    0.0
                }
            })
            .fold(f64::INFINITY, f64::min)
    }
    /// Whether a station lies between the boundary and WA, where the points go.
    fn inside(&self, s: f64) -> bool {
        self.distance(s) < self.reach() - 0.01
    }
}

/// A turnout of the crossover: its two sides, how far its ldS lies from WA along the main route, how far it may
/// be raised or lowered, and on the connection's ldS sleeper: the main route's distance from WA there, the
/// sleeper's offsets (a along, y across) in the main route's frame, the cant there, and +1 where the main route's
/// stations run away from WA; the connection's station at the ldS and at WA.
struct Turnout {
    sw: Value,
    before: Side,
    after: Side,
    lds_x: f64,
    /// How far it may be raised and lowered against the existing heights [m]: (up, down).
    lift: (f64, f64),
    lds: (f64, f64, f64, f64, f64),
    c_lds: f64,
    c_wa: f64,
    /// Along the connection from WA to the ldS, about every metre: the main route's distance from WA where its
    /// sleeper carries the connection (x, rising), the connection's station and what the cant adds there.
    branch_map: Vec<(f64, f64, f64)>,
    /// How far from WA a change in the turnout may reach with its curve: its ldS, or the other turnout's where that
    /// lies before it.
    bend_end: f64,
}

impl Turnout {
    /// Where the gradient may change in the turnout: halfway between WA and how far its curve may reach.
    fn knee(&self) -> f64 {
        self.bend_end / 2.0
    }
    /// The connection's station on the sleeper `x` from WA along the main route, and what the cant adds there.
    fn on_branch(&self, x: f64) -> Option<(f64, f64)> {
        let m = &self.branch_map;
        let i = m.iter().position(|p| p.0 >= x - 1e-9)?;
        if i == 0 {
            return Some((m[0].1, m[0].2));
        }
        let (p, q) = (m[i - 1], m[i]);
        let f = (x - p.0) / (q.0 - p.0);
        Some((p.1 + (q.1 - p.1) * f, p.2 + (q.2 - p.2) * f))
    }
    /// How far from WA along the main route the sleeper lies that carries the connection at station `b`.
    fn x_at_branch(&self, b: f64) -> Option<f64> {
        let m = &self.branch_map;
        let along = |s: f64| (s - m[0].1).abs();
        let want = along(b);
        let i = m.iter().position(|p| along(p.1) >= want - 1e-9)?;
        if i == 0 {
            return Some(m[0].0);
        }
        let (p, q) = (m[i - 1], m[i]);
        Some(p.0 + (q.0 - p.0) * (want - along(p.1)) / (along(q.1) - along(p.1)).max(1e-12))
    }
    fn name(&self) -> Value {
        self.sw.get("name").or(self.sw.get("switchId")).cloned().unwrap_or(Value::Null)
    }
    fn side(&self, before: bool) -> &Side {
        if before { &self.before } else { &self.after }
    }
    fn side_mut(&mut self, before: bool) -> &mut Side {
        if before { &mut self.before } else { &mut self.after }
    }
    /// Where the plane is read: at the ldS and `back` before it towards WA.
    fn fit_points(&self, back: f64) -> [f64; 2] {
        [self.lds_x, (self.lds_x - back).max(0.0)]
    }
    /// The heights as they are at WA and their gradient to the ldS: what the plane is reckoned from.
    fn base(&self) -> (f64, f64) {
        let r0 = self.after.reference(0.0);
        (r0, (self.after.reference(self.lds_x) - r0) / self.lds_x)
    }
    /// The gradient of the line as it is from one boundary to the other, along x: what the plane keeps near.
    fn line_grade(&self) -> f64 {
        let (b, a) = (self.before.reach(), self.after.reach());
        (self.after.reference(a) - self.before.reference(b)) / (a + b)
    }
}

/// The plane of each turnout: per turnout its height at WA and its gradient along the main route away from WA,
/// each as the heights as they are give them and a variable beside it — and the gradient change at its knee, a
/// variable too where it may bend, with the Regelwert there.
struct Planes {
    n: usize,
    base: Vec<(f64, f64)>,
    bends: Vec<bool>,
    knee: Vec<f64>,
    radius: Vec<f64>,
}

impl Planes {
    fn of(ts: &[Turnout], bends: &[bool]) -> Planes {
        Planes {
            n: 3 * ts.len(),
            base: ts.iter().map(Turnout::base).collect(),
            bends: bends.to_vec(),
            knee: ts.iter().map(Turnout::knee).collect(),
            radius: ts.iter().map(|t| t.after.radius_at(t.knee())).collect(),
        }
    }
    /// The main route's height `x` from WA in turnout t's plane.
    fn at(&self, t: usize, x: f64) -> Aff {
        let (z0, g0) = self.base[t];
        Aff::var(self.n, 3 * t, z0 + g0 * x).lin(1.0, &Aff::var(self.n, 3 * t + 1, 0.0), x)
    }
    fn grade(&self, t: usize) -> Aff {
        Aff::var(self.n, 3 * t + 1, self.base[t].1)
    }
    /// The gradient change at turnout t's knee, along x: none where it may not bend.
    fn bend(&self, t: usize) -> Aff {
        if self.bends[t] {
            Aff::var(self.n, 3 * t + 2, 0.0)
        } else {
            Aff::konst(self.n, 0.0)
        }
    }
    /// The main route's height `x` from WA as turnout t lies: its plane from the knee to the ldS, towards WA as the
    /// change there gives it (its tangents, the curve left out).
    fn main(&self, t: usize, x: f64) -> Aff {
        self.at(t, x).lin(1.0, &self.bend(t), (self.knee[t] - x).max(0.0))
    }
    /// The gradient at WA along x.
    fn wa_grade(&self, t: usize) -> Aff {
        self.grade(t).minus(&self.bend(t))
    }
    /// The height `d` from WA on a side of turnout t as the turnout's line runs on beyond its edge: before WA its
    /// gradient at WA (a change in the turnout taken), on the main route its plane.
    fn beyond(&self, t: usize, before: bool, d: f64) -> Aff {
        if before {
            self.main(t, 0.0).lin(1.0, &self.wa_grade(t), -d)
        } else {
            self.at(t, d)
        }
    }
    /// Its gradient there, walking away from the turnout.
    fn away(&self, t: usize, before: bool) -> Aff {
        if before { self.wa_grade(t).times(-1.0) } else { self.grade(t) }
    }
    /// The radius a change `d` at turnout t's knee is written with: the Regelwert, or as much more as a curve of the
    /// least length asks.
    fn written(&self, t: usize, d: f64) -> f64 {
        js_round(self.radius[t].max(MIN_CURVE / d.abs()).min(MAX_RADIUS))
    }
    /// What the curve of a change `d` at turnout t's knee adds `x` from WA to its tangents.
    fn sag(&self, t: usize, d: f64, x: f64) -> f64 {
        if d.abs() < FREE_CHANGE {
            return 0.0;
        }
        let r = self.written(t, d);
        let off = (r * d.abs() / 2.0 - (x - self.knee[t]).abs()).max(0.0);
        d.signum() * off * off / (2.0 * r)
    }
    /// The branch's height on the ldS sleeper, in the plane of the main route's sleepers.
    fn lds_height(&self, t: usize, tu: &Turnout) -> Aff {
        let (xm, a, y, cant, sense) = tu.lds;
        self.at(t, xm + sense * a).plus(cant / RUNNING_CIRCLE_DISTANCE * y)
    }
}

/// The connection between the two ldS as the planes make it, along its stations: from the first turnout's WA (at
/// its smaller station) to the second's.
struct Link {
    first: usize,
    second: usize,
    s1: f64,
    s2: f64,
    z1: Aff,
    z2: Aff,
    g1: Aff,
    g2: Aff,
    change: Aff,
    meet: Aff,
    mode: &'static str,
    limit: f64,
}

fn link_of(p: &Planes, ts: &[Turnout], c: &Crossover, ask: &Ask, one: bool) -> Link {
    let (first, second) = if ts[c.pair.0].c_wa <= ts[c.pair.1].c_wa {
        c.pair
    } else {
        (c.pair.1, c.pair.0)
    };
    let (tf, tsd) = (&ts[first], &ts[second]);
    let (s1, s2) = (tf.c_lds, tsd.c_lds);
    let (z1, z2) = (p.lds_height(first, tf), p.lds_height(second, tsd));
    // The branch's gradient at the ldS as it is written: straight from the point before it to the ldS — WA, or where
    // the turnout changes its gradient, the change carried onto the branch on its sleeper (`knee_point`), the cant's
    // share with it. Read from WA where it bends, the cant's share would be spread over the whole turnout, and the
    // connection kink at the ldS by what that differs.
    let before_lds = |t: usize, tu: &Turnout| -> (f64, Aff) {
        if p.bends[t] {
            if let Some((b, add)) = tu.on_branch(p.knee[t]) {
                if (tu.c_lds - b).abs() > 0.5 && (b - tu.c_wa).abs() > 0.5 {
                    return (b, p.main(t, p.knee[t]).plus(add));
                }
            }
        }
        (tu.c_wa, p.at(t, 0.0))
    };
    let ((b1, w1), (b2, w2)) = (before_lds(first, tf), before_lds(second, tsd));
    let g1 = z1.minus(&w1).times(1.0 / (s1 - b1));
    let g2 = w2.minus(&z2).times(1.0 / (b2 - s2));
    let apart = s2 - s1;
    let m = (s1 + s2) / 2.0;
    // Each ldS's gradient carried on to the middle between them: one height there.
    let meet = z1.lin(1.0, &g1, m - s1).minus(&z2.lin(1.0, &g2, -(s2 - m)));
    let change = g2.minus(&g1);
    let r = per_track(ask.radius, &c.id, ask.default_radius) + RADIUS_STEP;
    let (mode, limit) = if one || apart < APART_FREE {
        ("plane", 0.0)
    } else if apart < APART_CURVE {
        ("free", FREE_HELD)
    } else {
        // The curve between the two ldS: its length, at least 20 m, no more than the room between them.
        ("curve", ask.max_change.min(FREE_HELD.max(apart / r)))
    };
    Link {
        first,
        second,
        s1,
        s2,
        z1,
        z2,
        g1,
        g2,
        change,
        meet,
        mode,
        limit,
    }
}

/// A crossover of the group: its connection, its length and its two turnouts (indices into the group's).
struct Crossover {
    id: String,
    c_len: f64,
    pair: (usize, usize),
}

/// A track two turnouts of the group share — the main route of both, the track between two toes, or one's and the
/// other's —: the side of each (turnout, before WA?), how far apart their edges lie along it and the Regelwert there.
struct Shared {
    a: (usize, bool),
    b: (usize, bool),
    len: f64,
    radius: f64,
}

/// A side's boundary as its approach sees it: its line there (`zb`, `gb` along u, towards the turnout), how far in
/// the curves beyond it reach (`from`) and the approach's length.
struct Bound {
    side: (usize, bool),
    zb: f64,
    gb: f64,
    from: f64,
    len: f64,
}

/// Crossovers that share tracks, worked out as one area: their turnouts, the crossovers, the shared tracks, the
/// boundaries of the others.
struct Group {
    ts: Vec<Turnout>,
    conns: Vec<Crossover>,
    shared: Vec<Shared>,
    bounds: Vec<Bound>,
}

/// Where a turnout's plane meets the track of a side: at WA before it, at the ldS on the main route.
fn edge(tu: &Turnout, before: bool) -> f64 {
    if before { 0.0 } else { tu.lds_x }
}

/// How two planes meet across a shared track: each carried on from its edge to the middle between them, one height
/// there, the change there as small as the room asks — the rule of the two ldS (less than 5 m none, below 20 m
/// one too small for a curve, else its curve within the stretch).
fn shared_link(p: &Planes, g: &Group, sh: &Shared, ask: &Ask) -> (Aff, Aff, f64, &'static str) {
    let ((t1, b1), (t2, b2)) = (sh.a, sh.b);
    let (e1, e2) = (edge(&g.ts[t1], b1), edge(&g.ts[t2], b2));
    let m = sh.len / 2.0;
    let meet = p.beyond(t1, b1, e1 + m).minus(&p.beyond(t2, b2, e2 + m));
    // Along the track from the first edge to the second.
    let change = p.away(t2, b2).times(-1.0).minus(&p.away(t1, b1));
    let (mode, limit) = meet_rule(sh.len, sh.radius, ask);
    (meet, change, limit, mode)
}

/// How two lines may meet halfway along a stretch `len` long: less than 5 m none, below 21 m one too small for a
/// curve, else its curve (radius `radius` rounded up) within the stretch.
fn meet_rule(len: f64, radius: f64, ask: &Ask) -> (&'static str, f64) {
    if len / 2.0 < ROUND_ROOM || len < APART_FREE {
        ("plane", 0.0)
    } else if len < MIN_CURVE + 2.0 * ROUND_ROOM {
        ("free", FREE_HELD)
    } else {
        ("curve", ask.max_change.min(FREE_HELD.max((len - 2.0 * ROUND_ROOM) / (radius + RADIUS_STEP))))
    }
}

/// How a turnout's line meets the line at a boundary where its approach finds little room (a short track between
/// two toes, a boundary near the turnout): halfway between the curves beyond the boundary and the turnout's edge,
/// as two planes across a shared track do.
fn bound_link(p: &Planes, g: &Group, bd: &Bound, ask: &Ask) -> (Aff, Aff, f64) {
    let (t, before) = bd.side;
    let side = g.ts[t].side(before);
    let room = (bd.len - bd.from).max(0.0);
    let um = bd.from + room / 2.0;
    let d = side.reach() - um;
    let meet = p.beyond(t, before, d).plus(-(bd.zb + bd.gb * um));
    // Walking from the turnout towards the boundary: the turnout's gradient, then the boundary's line.
    let change = Aff::konst(p.n, -bd.gb).minus(&p.away(t, before));
    let (_, limit) = meet_rule(room, side.radius_at(d), ask);
    (meet, change, limit)
}

/// Step 1: the turnouts' planes — each turnout within its lift, the two of a crossover in one plane (`one`) or as
/// their distance allows, two planes across a shared track as its length allows where it is `coupled` (and a
/// turnout's line and a boundary's: `coupled` the shared tracks', then the boundaries'), nearest the
/// heights at each ldS and `plane_back` before it — where a turnout may `bend`, a change at its knee, its curve held
/// to the lift too (solved again with the change the last solution gives, until it stays). The variables, or what
/// cannot be kept.
fn solve_planes(g: &Group, ask: &Ask, hold: &Hold, one: &[bool], coupled: &[bool], bend: &[bool]) -> Result<(Planes, Vec<f64>), Broken> {
    let (p, v) = solve_planes_curved(g, ask, hold, one, coupled, bend)?;
    // A turnout that may change its gradient but does not — or by less than a curve can be written for (HP.AR.01), a
    // kink —: worked out again without one, its branch running straight from WA to the ldS (see `link_of`).
    let used: Vec<bool> = bend.iter().enumerate().map(|(t, b)| *b && p.bend(t).at(&v).abs() >= FREE_CHANGE).collect();
    if used != bend {
        if let Ok(again) = solve_planes_curved(g, ask, hold, one, coupled, &used) {
            return Ok(again);
        }
    }
    Ok((p, v))
}

/// The planes with the curves of the changes in the turnouts at their knees, worked out again until they hold still.
fn solve_planes_curved(g: &Group, ask: &Ask, hold: &Hold, one: &[bool], coupled: &[bool], bend: &[bool]) -> Result<(Planes, Vec<f64>), Broken> {
    let mut curve = vec![0.0; g.ts.len()];
    let (mut p, mut v) = solve_planes_with(g, ask, hold, one, coupled, bend, &curve)?;
    for _ in 0..CURVE_PASSES {
        let next: Vec<f64> = (0..g.ts.len()).map(|t| p.bend(t).at(&v)).collect();
        if next.iter().zip(&curve).all(|(a, b)| (a - b).abs() < 1e-6) {
            break;
        }
        curve = next;
        (p, v) = solve_planes_with(g, ask, hold, one, coupled, bend, &curve)?;
    }
    Ok((p, v))
}

/// …with the curves of the changes `curve` at the knees.
/// What a variant holds the planes to: how far each turnout may be lifted (up, down) — and, where given, the height
/// its main route is to have at the ldS and at WA, as near as the conditions let it (see [`variant_hold`]); `bend`,
/// whether its turnouts may change the gradient from the first, not only where no plane keeps the lifts; `straight`,
/// whether each connection has to run straight from ldS to ldS — both turnouts in one plane — or its planes are not
/// found; `bias`, per connection what its gradient change as written differs from the one the planes give it — the
/// fine adjustment's (see [`turnout_area_variant`]).
#[derive(Clone)]
struct Hold {
    lifts: Vec<(f64, f64)>,
    lds: Vec<Option<f64>>,
    wa: Vec<Option<f64>>,
    bend: bool,
    straight: bool,
    bias: Vec<f64>,
}

fn solve_planes_with(g: &Group, ask: &Ask, hold: &Hold, one: &[bool], coupled: &[bool], bend: &[bool], curve: &[f64]) -> Result<(Planes, Vec<f64>), Broken> {
    let lifts = &hold.lifts;
    let p = Planes::of(&g.ts, bend);
    let mut conds = Vec::new();
    let mut objective = Vec::new();
    for (t, tu) in g.ts.iter().enumerate() {
        let steps = (tu.lds_x / LIFT_SAMPLE).ceil().max(1.0) as usize;
        for k in 0..=steps {
            let x = tu.lds_x * k as f64 / steps as f64;
            within(
                &p.main(t, x).plus(p.sag(t, curve[t], x) - tu.after.reference(x)),
                lifts[t].0,
                lifts[t].1,
                "lift",
                &mut conds,
            );
        }
        // The change at the knee: its curve within WA and the ldS (or the other's), as large as allowed.
        if bend[t] {
            let term = (p.bend(t), (p.radius[t] + RADIUS_STEP) / 2.0);
            single(&term, p.knee[t], &mut conds);
            single(&term, tu.bend_end - p.knee[t], &mut conds);
            both(&p.bend(t), ask.max_change, "change", &mut conds);
            objective.push((p.bend(t), SMOOTH));
        }
        for x in tu.fit_points(ask.plane_back) {
            objective.push((p.at(t, x).plus(-tu.after.reference(x)), 1.0));
        }
        // Sensible: as steep as the line runs through the area, but where the points ask otherwise — the difference
        // over the turnout's length weighs as one more point.
        objective.push((p.grade(t).plus(-tu.line_grade()).times(tu.lds_x), 1.0));
        // A variant's heights at the ldS and at WA: as near as the conditions let them, before all else.
        if let Some(z) = hold.lds[t] {
            objective.push((p.at(t, tu.lds_x).plus(-z), TARGET));
        }
        if let Some(z) = hold.wa[t] {
            objective.push((p.main(t, 0.0).plus(-z), TARGET));
        }
    }
    for (k, (c, one)) in g.conns.iter().zip(one).enumerate() {
        let l = link_of(&p, &g.ts, c, ask, *one);
        // The change as it will be written: the planes' and what the fine adjustment found it to differ by.
        let change = l.change.plus(hold.bias.get(k).copied().unwrap_or(0.0));
        both(&l.meet, EQ, "connection", &mut conds);
        both(&change, l.limit, "connection", &mut conds);
        objective.push((change, SMOOTH));
    }
    for (sh, _) in g.shared.iter().zip(coupled).filter(|(_, c)| **c) {
        let (meet, change, limit, _) = shared_link(&p, g, sh, ask);
        both(&meet, EQ, "shared", &mut conds);
        both(&change, limit, "shared", &mut conds);
        objective.push((change, SMOOTH));
    }
    for (bd, _) in g.bounds.iter().zip(&coupled[g.shared.len()..]).filter(|(_, c)| **c) {
        let (meet, change, limit) = bound_link(&p, g, bd, ask);
        both(&meet, EQ, "bound", &mut conds);
        both(&change, limit, "bound", &mut conds);
        objective.push((change, SMOOTH));
    }
    let (v, _) = minimize(p.n, &objective, &conds);
    let b = broken(&conds, &v);
    if b.is_empty() { Ok((p, v)) } else { Err(b) }
}

/// The planes within `lifts`: every crossover in one plane where that fits, else each whose ldS lie 5 m apart or
/// more with a change between them — with which of them is in one plane.
fn planes_within(g: &Group, ask: &Ask, hold: &Hold, coupled: &[bool], bend: &[bool]) -> Result<(Planes, Vec<f64>, Vec<bool>), Broken> {
    let all = vec![true; g.conns.len()];
    let first = match solve_planes(g, ask, hold, &all, coupled, bend) {
        Ok((p, v)) => return Ok((p, v, all)),
        Err(b) => b,
    };
    let rules: Vec<bool> = g.conns.iter().map(|c| apart_of(&g.ts, c) < APART_FREE).collect();
    if rules == all || hold.straight {
        return Err(first);
    }
    solve_planes(g, ask, hold, &rules, coupled, bend).map(|(p, v)| (p, v, rules))
}

/// How far apart a crossover's two ldS lie on its connection (negative where they overlap).
fn apart_of(ts: &[Turnout], c: &Crossover) -> f64 {
    let (a, b) = if ts[c.pair.0].c_wa <= ts[c.pair.1].c_wa {
        c.pair
    } else {
        (c.pair.1, c.pair.0)
    };
    ts[b].c_lds - ts[a].c_lds
}

/// One approach: from the boundary (u = 0) to the turnout's edge (u = `len`: WA, on the main route the ldS), u
/// running towards the turnout. At the boundary the gradient as it is runs on (`zb`, `gb` along u), at the edge the
/// turnout's plane (`ze`, `gp`); the curves of the points beyond the boundary that reach in (u ≤ 0, tangent).
struct Approach<'a> {
    side: &'a Side,
    len: f64,
    zb: f64,
    gb: f64,
    ze: f64,
    gp: f64,
    blocks: Vec<(f64, f64)>,
}

/// A new point on an approach: where (u), its height and the gradient change there.
#[derive(Clone, Copy, Debug)]
struct Knot {
    u: f64,
    z: f64,
    change: f64,
}

impl Approach<'_> {
    fn d(&self, u: f64) -> f64 {
        self.side.reach() - u
    }
    fn radius(&self, u: f64) -> f64 {
        self.side.radius_at(self.d(u))
    }
    /// The heights along the approach as knots at `us` give them: before the first the boundary's line, after the last
    /// the plane's.
    fn z_at(&self, us: &[f64], zs: &[Aff], u: f64, n: usize) -> Aff {
        let k = us.len();
        if k == 0 || u <= us[0] {
            return if k == 0 {
                Aff::konst(n, self.zb + self.gb * u)
            } else {
                zs[0].plus(self.gb * (u - us[0]))
            };
        }
        if u >= us[k - 1] {
            return zs[k - 1].plus(self.gp * (u - us[k - 1]));
        }
        let i = us.iter().position(|&q| q >= u).unwrap_or(k - 1).max(1);
        let t = (u - us[i - 1]) / (us[i] - us[i - 1]);
        zs[i - 1].lin(1.0 - t, &zs[i], t)
    }

    /// The knots at `us` solved: their heights nearest those as they are within the conditions, or what breaks.
    fn solve_on(&self, us: &[f64], ask: &Ask) -> Result<Vec<Knot>, Broken> {
        let k = us.len();
        let n = k.saturating_sub(2);
        let on_b = |u: f64| self.zb + self.gb * u;
        let on_p = |u: f64| self.ze + self.gp * (u - self.len);
        let mut conds = Vec::new();
        if k == 0 {
            both(&Aff::konst(0, on_b(self.len) - self.ze), EQ, "approach", &mut conds);
            both(&Aff::konst(0, self.gb - self.gp), 1e-7, "approach", &mut conds);
            let b = broken(&conds, &[]);
            return if b.is_empty() { Ok(Vec::new()) } else { Err(b) };
        }
        // The first knot on the boundary's line, the last on the plane's; those between free, around the straight
        // between the two.
        let (za, zb) = (on_b(us[0]), on_p(us[k - 1]));
        let zs: Vec<Aff> = (0..k)
            .map(|i| {
                let base = if k > 1 { za + (zb - za) * (us[i] - us[0]) / (us[k - 1] - us[0]) } else { za };
                if i == 0 || i + 1 == k {
                    Aff::konst(n, base)
                } else {
                    Aff::var(n, i - 1, base)
                }
            })
            .collect();
        if k == 1 {
            both(&Aff::konst(n, za - zb), EQ, "approach", &mut conds);
        }
        let mut slopes = vec![Aff::konst(n, self.gb)];
        for i in 1..k {
            slopes.push(zs[i].minus(&zs[i - 1]).times(1.0 / (us[i] - us[i - 1])));
        }
        slopes.push(Aff::konst(n, self.gp));
        let changes: Vec<Aff> = (0..k).map(|i| slopes[i + 1].minus(&slopes[i])).collect();
        let half = |i: usize| (self.radius(us[i]) + RADIUS_STEP) / 2.0;
        let mut objective = Vec::new();
        for (i, d) in changes.iter().enumerate() {
            both(d, ask.max_change, "change", &mut conds);
            objective.push((d.clone(), SMOOTH));
            let term = (d.clone(), half(i));
            // Beside the next knot's curve, the first clear of the boundary, the last out of the turnout (HP.AR.06).
            if i + 1 < k {
                pair(&term, &(changes[i + 1].clone(), half(i + 1)), us[i + 1] - us[i], &mut conds);
            }
            if i == 0 {
                single(&term, us[0], &mut conds);
            }
            if i + 1 == k {
                single(&term, self.len - us[i], &mut conds);
            }
            // Clear of the curves beyond the boundary that reach in.
            for &(u, t) in &self.blocks {
                single(&term, us[i] - u - t, &mut conds);
            }
            // Where its radius is the Regelwert: out of a stretch that asks for a larger one.
            let room = self.side.clear_of_faster(self.d(us[i]), self.radius(us[i]));
            if room.is_finite() {
                single(&term, room, &mut conds);
            }
        }
        let steps = (self.len / SAMPLE).ceil().max(1.0) as usize;
        for j in 0..=steps {
            let u = self.len * j as f64 / steps as f64;
            objective.push((self.z_at(us, &zs, u, n).plus(-self.side.reference(self.d(u))), 1.0));
        }
        let (v, _) = minimize(n, &objective, &conds);
        let b = broken(&conds, &v);
        if !b.is_empty() {
            return Err(b);
        }
        Ok((0..k)
            .map(|i| Knot {
                u: us[i],
                z: zs[i].at(&v),
                change: changes[i].at(&v),
            })
            .collect())
    }

    /// How far the heights the knots give lie from those as they are, squared and summed, and their changes.
    fn cost(&self, knots: &[Knot]) -> f64 {
        let us: Vec<f64> = knots.iter().map(|q| q.u).collect();
        let zs: Vec<Aff> = knots.iter().map(|q| Aff::konst(0, q.z)).collect();
        let steps = (self.len / SAMPLE).ceil().max(1.0) as usize;
        let heights: f64 = (0..=steps)
            .map(|j| {
                let u = self.len * j as f64 / steps as f64;
                (self.z_at(&us, &zs, u, 0).k - self.side.reference(self.d(u))).powi(2)
            })
            .sum();
        heights + SMOOTH * knots.iter().map(|q| q.change * q.change).sum::<f64>()
    }

    /// Two points between `lo` and `hi`, each where the pair keeps the conditions and lies nearest the heights as
    /// they are: an S between the boundary's line and the plane's where no grid finds room for it.
    fn two_points(&self, lo: f64, hi: f64, ask: &Ask) -> Option<Vec<Knot>> {
        let step = ((hi - lo) / 60.0).max(0.5);
        let n = ((hi - lo) / step).floor() as usize;
        let mut best: Option<(f64, Vec<Knot>)> = None;
        for i in 0..=n {
            let ua = lo + step * i as f64;
            for j in i + 1..=n {
                let ub = lo + step * j as f64;
                if ub - ua < 2.0 * PAD {
                    continue;
                }
                let Ok(k) = self.solve_on(&[ua, ub], ask) else { continue };
                let c = self.cost(&k);
                if best.as_ref().is_none_or(|b| c < b.0) {
                    best = Some((c, k));
                }
            }
        }
        best.map(|b| b.1)
    }

    /// The knots moved to where they lie best, those that change the gradient by too little let go, and the rest
    /// moved again.
    fn polish(&self, k: Vec<Knot>, lo: f64, hi: f64, ask: &Ask) -> Vec<Knot> {
        let k = self.refine(k, lo, hi, ask);
        match self.rounds(k.iter().map(|q| q.u).collect(), ask) {
            Ok(fewer) if fewer.len() < k.len() => self.refine(fewer, lo, hi, ask),
            _ => k,
        }
    }

    /// The knots moved, one at a time and as long as it helps, to where they lie nearer the heights as they are.
    fn refine(&self, mut best: Vec<Knot>, lo: f64, hi: f64, ask: &Ask) -> Vec<Knot> {
        let mut cost = self.cost(&best);
        for step in REFINE_STEPS {
            let mut moved = true;
            let mut passes = 0;
            while moved && passes < 4 {
                moved = false;
                passes += 1;
                for i in 0..best.len() {
                    for dir in [-1.0, 1.0] {
                        let mut us: Vec<f64> = best.iter().map(|q| q.u).collect();
                        us[i] += dir * step;
                        let (a, b) = (if i == 0 { lo } else { us[i - 1] + 1.0 }, if i + 1 == us.len() { hi } else { us[i + 1] - 1.0 });
                        if us[i] < a || us[i] > b {
                            continue;
                        }
                        let Ok(k) = self.solve_on(&us, ask) else { continue };
                        let c = self.cost(&k);
                        if c < cost - 1e-12 {
                            (best, cost, moved) = (k, c, true);
                        }
                    }
                }
            }
        }
        best
    }

    /// Solved in rounds: a knot whose gradient changes by less than MIN_CHANGE is let go and the rest solved again,
    /// so that few changes of a size that counts remain; where letting them go breaks a condition, the round before
    /// stands.
    fn rounds(&self, us: Vec<f64>, ask: &Ask) -> Result<Vec<Knot>, Broken> {
        let mut best = self.solve_on(&us, ask)?;
        for _ in 0..ROUNDS {
            let keep: Vec<f64> = best.iter().filter(|q| q.change.abs() >= MIN_CHANGE).map(|q| q.u).collect();
            if keep.len() == best.len() || keep.len() < 2 {
                break;
            }
            match self.solve_on(&keep, ask) {
                Ok(next) => best = next,
                Err(_) => break,
            }
        }
        Ok(best)
    }

    /// The new points of the approach: on a grid as fine as the points allowed and the curves leave room for,
    /// coarser where that finds nothing; else one point where the two lines meet, or none where they are one.
    fn solve(&self, ask: &Ask) -> Result<Vec<Knot>, Broken> {
        let lo = self.blocks.iter().map(|&(u, t)| u + t + PAD).fold(PAD, f64::max);
        let hi = self.len - PAD;
        let max_points = ask.max_points.max(2);
        let mut first: Option<Broken> = None;
        if hi > lo {
            let count = |sp: f64| ((hi - lo) / sp).floor() as usize + 1;
            let mut spacing = MIN_SPACING;
            while count(spacing) > max_points {
                spacing *= 1.25;
            }
            loop {
                let n = count(spacing).max(2);
                let us: Vec<f64> = (0..n).map(|k| lo + (hi - lo) * (k as f64 + 0.5) / n as f64).collect();
                match self.rounds(us, ask) {
                    Ok(k) => return Ok(self.polish(k, lo, hi, ask)),
                    Err(e) => {
                        first.get_or_insert(e);
                    }
                }
                if n <= 3 {
                    break;
                }
                spacing *= 1.5;
            }
            // Two points, wherever they fit best: the first on the boundary's line, the second on the plane's.
            if let Some(k) = self.two_points(lo, hi, ask) {
                return Ok(self.polish(k, lo, hi, ask));
            }
        }
        let tries: Vec<Vec<f64>> = if (self.gb - self.gp).abs() < 1e-9 {
            vec![Vec::new()]
        } else {
            let u = (self.ze - self.gp * self.len - self.zb) / (self.gb - self.gp);
            if u > 0.0 && u < self.len { vec![vec![u]] } else { Vec::new() }
        };
        for us in tries {
            match self.solve_on(&us, ask) {
                Ok(k) => return Ok(k),
                Err(e) => {
                    first.get_or_insert(e);
                }
            }
        }
        Err(first.unwrap_or_else(|| vec![("approach", 0.0)]))
    }
}

/// What the request asks: the connection's id, a boundary station on each of the four other tracks, how many new
/// points a track may get, the gradient change allowed [1], how far each turnout may be raised or lowered [m], how
/// far before each ldS the plane is read [m], the radius of the curves per track [m] and the existing axis' heights
/// per track ([[station, z]]).
pub struct Ask<'a> {
    pub connection: &'a str,
    pub bounds: &'a Value,
    pub max_points: usize,
    pub max_change: f64,
    /// Per turnout (switchId) how far it may be raised or lowered [m]: one number for both, or `{ up, down }` — what
    /// is left out is `default_lift`.
    pub lift: &'a Value,
    pub default_lift: f64,
    pub plane_back: f64,
    pub radius: &'a Value,
    pub default_radius: f64,
    /// Per track the Regelwert along it, where handed in: [[from, to, radius]] by station — a new point's curve takes
    /// the one where it lies and keeps out of a stretch that asks for more.
    pub radius_spans: &'a Value,
    pub references: &'a Value,
    /// Whether the gradient may change in a turnout, its curve between WA and the ldS, where no plane keeps the lifts.
    pub bend: bool,
    /// Whether the crossovers that share a track with this one are worked out with it (`crossover_group`); else it
    /// is worked out alone, a boundary on each of its four tracks, the turnouts beyond as they are.
    pub together: bool,
}

fn err(code: &str, detail: Value) -> Value {
    json!({ "error": code, "detail": detail })
}

fn per_track(v: &Value, id: &str, default: f64) -> f64 {
    v.get(id).and_then(Value::as_f64).filter(|x| x.is_finite() && *x > 0.0).unwrap_or(default)
}

/// The turnouts a track is the branch of, with the end it is: (switch, end).
fn branch_of<'a>(switches: &'a [Value], id: &str) -> Vec<(&'a Value, &'a str)> {
    switches
        .iter()
        .filter(|sw| is_turnout(sw))
        .filter_map(|sw| {
            let p = turnout_diverging_port(sw);
            (port_track(sw, p).is_some_and(|t| js_string(Some(t)) == id)).then(|| port_end(sw, p).map(|e| (sw, e)))?
        })
        .collect()
}

/// The tracks of a crossover: the connection, and per turnout the track before WA and the main route after it —
/// as `{ connection, switches: [id, id], tracks: [5 ids] }`, or an error.
pub fn crossover_tracks(tracks: &[Value], switches: &[Value], connection: &str) -> Value {
    let ends = branch_of(switches, connection);
    if ends.len() != 2 || strict_eq(ends[0].0.get("switchId"), ends[1].0.get("switchId")) || ends[0].1 == ends[1].1 {
        return err("not_crossover", json!({}));
    }
    let mut out = vec![json!(connection)];
    for (sw, _) in &ends {
        for p in ["A", turnout_line_port(sw)] {
            match port_track(sw, p) {
                Some(t) if tracks.iter().any(|x| strict_eq(x.get("id"), Some(t))) => out.push(t.clone()),
                _ => return err("crossover_open", json!({ "switch": sw.get("name").or(sw.get("switchId")) })),
            }
        }
    }
    // Five tracks, each once: a track at both turnouts would be two lines at once.
    let mut ids: Vec<String> = out.iter().map(|v| js_string(Some(v))).collect();
    ids.sort();
    ids.dedup();
    if ids.len() != out.len() {
        return err("crossover_shared", json!({}));
    }
    json!({
        "connection": connection,
        "switches": ends.iter().map(|(sw, _)| sw.get("switchId").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
        "tracks": out,
    })
}

/// How far from a turnout's WA a boundary may lie on one of its tracks (`wa_at_end`: WA at the track's end): up to
/// the track's other end, or where another turnout's area begins there — its toe's track keeps none of it, its
/// main route or branch the stretch from its WA to its ldS (else, where its form is not known, its elements).
fn room_on(tracks: &[Value], switches: &[Value], track: &Value, wa_at_end: bool, own: &Value, o: &SleeperOptions) -> f64 {
    let id = js_string(track.get("id"));
    let length = length_of(track);
    let far = if wa_at_end { "BEGIN" } else { "END" };
    let mut room = length;
    for sw in switches.iter().filter(|s| !strict_eq(s.get("switchId"), own.get("switchId"))) {
        let ports: Vec<String> = sw
            .get("ports")
            .and_then(Value::as_object)
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        for p in ports {
            if !(port_track(sw, &p).is_some_and(|t| js_string(Some(t)) == id) && port_end(sw, &p) == Some(far)) {
                continue;
            }
            let turnout = is_turnout(sw);
            if turnout && p == "A" {
                continue;
            }
            let lds = turnout.then(|| coupling_of(tracks, switches, sw, o)).flatten().map(|c| {
                if p == turnout_line_port(sw) {
                    c.frame.main.distance(c.frame.lds_main)
                } else {
                    c.frame.lds_branch_distance
                }
            });
            let body = lds.unwrap_or_else(|| {
                track
                    .get("elements")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter(|e| strict_eq(get(e, "switchId"), sw.get("switchId")))
                    .map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0))
                    .sum()
            });
            room = room.min(length - body);
        }
    }
    room.max(0.0)
}

fn side_of(tracks: &[Value], switches: &[Value], sw: &Value, port: &str, ask: &Ask, o: &SleeperOptions) -> Result<Side, Value> {
    let id = port_track(sw, port).map(|t| js_string(Some(t))).unwrap_or_default();
    let track = tracks
        .iter()
        .find(|t| js_string(t.get("id")) == id)
        .ok_or_else(|| err("crossover_open", json!({})))?;
    if heights(track).len() < 2 {
        return Err(err("no_gradient", json!({ "trackId": id })));
    }
    // A shared track has no boundary of its own: it is set where the other turnout's plane begins (group_of).
    let boundary = ask.bounds.get(&id).and_then(Value::as_f64).unwrap_or(f64::NAN);
    let node_at_end = port_end(sw, port) == Some("END");
    let length = length_of(track);
    let room = room_on(tracks, switches, track, node_at_end, sw, o);
    let dist = |s: f64| if node_at_end { length - s } else { s };
    let mut refs: Vec<(f64, f64)> = ask
        .references
        .get(&id)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| Some((dist(p.get(0)?.as_f64()?), p.get(1)?.as_f64()?)))
        .collect();
    refs.sort_by(|p, q| p.0.total_cmp(&q.0));
    let mut spans: Vec<(f64, f64, f64)> = ask
        .radius_spans
        .get(&id)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|sp| {
            let (a, b, r) = (dist(sp.get(0)?.as_f64()?), dist(sp.get(1)?.as_f64()?), sp.get(2)?.as_f64()?);
            (r > 0.0).then_some((a.min(b), a.max(b), r))
        })
        .collect();
    spans.sort_by(|p, q| p.0.total_cmp(&q.0));
    Ok(Side {
        track: track.clone(),
        node_at_end,
        length,
        room,
        boundary,
        refs,
        spans,
        radius: per_track(ask.radius, &id, ask.default_radius),
    })
}

fn turnout_of(tracks: &[Value], switches: &[Value], sw: &Value, end: &str, c_len: f64, ask: &Ask, o: &SleeperOptions) -> Result<Turnout, Value> {
    let before = side_of(tracks, switches, sw, "A", ask, o)?;
    let after = side_of(tracks, switches, sw, turnout_line_port(sw), ask, o)?;
    let name = sw.get("name").or(sw.get("switchId"));
    let no_coupling = || err("no_coupling", json!({ "switch": name }));
    let c = coupling_of(tracks, switches, sw, o).ok_or_else(no_coupling)?;
    // The turnout's own ldS — where two overlap, each its own: there all three tracks are coupled.
    let lds_b = c.frame.branch.station(c.frame.lds_branch_distance.min(c_len));
    let (_, main_st, branch_st) = sleeper_through(&c.frame, "branch", lds_b).ok_or_else(no_coupling)?;
    let (a, y) = sleeper_offsets(&c.frame.main, &c.frame.branch, main_st, branch_st).ok_or_else(no_coupling)?;
    let cant = section_at_station(&c.frame.main.track, main_st)
        .get("cant")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let lds_x = c.frame.main.distance(c.frame.lds_main);
    if after.length < lds_x + 1.0 {
        return Err(err("main_short", json!({ "trackId": after.track.get("id"), "switch": name })));
    }
    let lift = lift_asked(ask, sw);
    // The connection sleeper by sleeper from WA to the ldS: where the main route carries it, the cant's share.
    let lds_d = c.frame.lds_branch_distance.min(c_len);
    let steps = lds_d.ceil().max(1.0) as usize;
    let mut branch_map = vec![(0.0, c.frame.branch.station(0.0), 0.0)];
    for k in 1..=steps {
        let b = c.frame.branch.station(lds_d * k as f64 / steps as f64);
        let Some((_, m_st, b_st)) = sleeper_through(&c.frame, "branch", b) else {
            continue;
        };
        let Some((a, y)) = sleeper_offsets(&c.frame.main, &c.frame.branch, m_st, b_st) else {
            continue;
        };
        let cant = section_at_station(&c.frame.main.track, m_st).get("cant").and_then(Value::as_f64).unwrap_or(0.0);
        let x = c.frame.main.distance(m_st) + c.frame.main.sense * a;
        if branch_map.last().is_some_and(|p| x > p.0 + 1e-6) {
            branch_map.push((x, b_st, cant / RUNNING_CIRCLE_DISTANCE * y));
        }
    }
    Ok(Turnout {
        sw: sw.clone(),
        lds: (c.frame.main.distance(main_st), a, y, cant, c.frame.main.sense),
        c_lds: lds_b,
        c_wa: if end == "END" { c_len } else { 0.0 },
        before,
        after,
        lds_x,
        lift,
        branch_map,
        bend_end: lds_x,
    })
}

/// How far a turnout may be raised and lowered [m] as `ask` says: (up, down).
fn lift_asked(ask: &Ask, sw: &Value) -> (f64, f64) {
    let given = ask.lift.get(js_string(sw.get("switchId")));
    let limit = |v: Option<&Value>| v.and_then(Value::as_f64).filter(|x| x.is_finite() && *x >= 0.0);
    match given {
        Some(v) if v.is_object() => (limit(v.get("up")).unwrap_or(ask.default_lift), limit(v.get("down")).unwrap_or(ask.default_lift)),
        v => {
            let l = limit(v).unwrap_or(ask.default_lift);
            (l, l)
        }
    }
}

/// The crossovers worked out together with the one picked: `together`, every crossover that shares a track with
/// one of them, else the picked one alone — as `crossover_tracks` gives each, the picked one first.
fn crossovers_with(tracks: &[Value], switches: &[Value], connection: &str, together: bool) -> Result<Vec<Value>, Value> {
    let first = crossover_tracks(tracks, switches, connection);
    if first.get("error").is_some() {
        return Err(first);
    }
    if !together {
        return Ok(vec![first]);
    }
    let all: Vec<Value> = tracks
        .iter()
        .map(|t| js_string(t.get("id")))
        .filter(|id| *id != connection && branch_of(switches, id).len() == 2)
        .map(|id| crossover_tracks(tracks, switches, &id))
        .filter(|c| c.get("error").is_none())
        .collect();
    let outer = |c: &Value| -> Vec<String> {
        c["tracks"]
            .as_array()
            .map(|a| a.iter().skip(1).map(|v| js_string(Some(v))).collect())
            .unwrap_or_default()
    };
    let mut group = vec![first];
    let mut i = 0;
    while i < group.len() {
        let mine = outer(&group[i]);
        for c in &all {
            if group.iter().any(|g| g["connection"] == c["connection"]) {
                continue;
            }
            if outer(c).iter().any(|t| mine.contains(t)) {
                group.push(c.clone());
            }
        }
        i += 1;
    }
    Ok(group)
}

/// The tracks of the crossovers worked out with the one picked (decision 0021) — `together` every one that shares
/// a track with it, else it alone: `{ connections, switches, crossovers: [{ connection, switches }], tracks: [{
/// trackId, switchId, side: before|after, waAtEnd, farthest }], shared: [trackId] }` — `tracks` those that take a
/// boundary (`farthest` how far from WA it may lie: before another turnout's area, `room_on`), `shared` those two
/// turnouts of the group share —, or an error.
pub fn crossover_group(tracks: &[Value], switches: &[Value], connection: &str, together: bool, o: &SleeperOptions) -> Value {
    let group = match crossovers_with(tracks, switches, connection, together) {
        Ok(g) => g,
        Err(e) => return e,
    };
    let mut sides: Vec<(String, Value, &'static str, bool, f64)> = Vec::new();
    for c in &group {
        for sw_id in c["switches"].as_array().into_iter().flatten() {
            let Some(sw) = switches.iter().find(|s| strict_eq(s.get("switchId"), Some(sw_id))) else {
                continue;
            };
            for (port, side) in [("A", "before"), (turnout_line_port(sw), "after")] {
                let Some(t) = port_track(sw, port) else { continue };
                let at_end = port_end(sw, port) == Some("END");
                let id = js_string(Some(t));
                let room = tracks
                    .iter()
                    .find(|x| js_string(x.get("id")) == id)
                    .map(|track| room_on(tracks, switches, track, at_end, sw, o))
                    .unwrap_or(0.0);
                sides.push((id, sw_id.clone(), side, at_end, room));
            }
        }
    }
    let count = |id: &str| sides.iter().filter(|s| s.0 == id).count();
    let mut shared: Vec<String> = sides.iter().filter(|s| count(&s.0) > 1).map(|s| s.0.clone()).collect();
    shared.dedup();
    shared.sort();
    shared.dedup();
    json!({
        "connections": group.iter().map(|c| c["connection"].clone()).collect::<Vec<_>>(),
        "switches": group.iter().flat_map(|c| c["switches"].as_array().cloned().unwrap_or_default()).collect::<Vec<_>>(),
        "crossovers": group.iter().map(|c| json!({ "connection": c["connection"], "switches": c["switches"] })).collect::<Vec<_>>(),
        "tracks": sides.iter().filter(|s| count(&s.0) == 1).map(|s| json!({ "trackId": s.0, "switchId": s.1, "side": s.2, "waAtEnd": s.3, "farthest": number(s.4) })).collect::<Vec<_>>(),
        "shared": shared,
    })
}

/// The group as it is worked out: its turnouts with their sides — a shared track's boundary where the other
/// turnout's plane begins —, its crossovers and shared tracks; every boundary checked.
fn group_of(tracks: &[Value], switches: &[Value], ask: &Ask, o: &SleeperOptions) -> Result<Group, Value> {
    let crossovers = crossovers_with(tracks, switches, ask.connection, ask.together)?;
    let mut ts: Vec<Turnout> = Vec::new();
    let mut conns: Vec<Crossover> = Vec::new();
    for c in &crossovers {
        let id = js_string(c.get("connection"));
        let conn = tracks
            .iter()
            .find(|t| js_string(t.get("id")) == id)
            .ok_or_else(|| err("not_crossover", json!({})))?;
        if let Some(p) = heights(conn).iter().find(|p| get(p, "locked").and_then(Value::as_bool).unwrap_or(false)) {
            return Err(err("locked", json!({ "trackId": id, "station": number(station_of(p)) })));
        }
        let c_len = length_of(conn);
        let first = ts.len();
        for (sw, end) in branch_of(switches, &id) {
            ts.push(turnout_of(tracks, switches, sw, end, c_len, ask, o)?);
        }
        conns.push(Crossover {
            id,
            c_len,
            pair: (first, first + 1),
        });
        // Where the ldS overlap, a change in one turnout keeps before the other's ldS: there all three are coupled.
        for (t, o) in [(first, first + 1), (first + 1, first)] {
            let (own, other) = (&ts[t], &ts[o]);
            let (there, mine) = (other.c_lds - own.c_wa, own.c_lds - own.c_wa);
            if there * mine > 0.0 && there.abs() < mine.abs() {
                if let Some(x) = own.x_at_branch(other.c_lds) {
                    ts[t].bend_end = ts[t].bend_end.min(x);
                }
            }
        }
    }
    // The tracks two turnouts share: each side's boundary where the other's plane begins.
    let mut by_track: Vec<(String, Vec<(usize, bool)>)> = Vec::new();
    for (t, tu) in ts.iter().enumerate() {
        for (side, before) in [(&tu.before, true), (&tu.after, false)] {
            let id = side.id();
            match by_track.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1.push((t, before)),
                None => by_track.push((id, vec![(t, before)])),
            }
        }
    }
    let mut shared = Vec::new();
    for (id, at) in &by_track {
        match at.as_slice() {
            [_] => {}
            [(t1, b1), (t2, b2)] => {
                let (s1, s2) = (ts[*t1].side(*b1), ts[*t2].side(*b2));
                if s1.node_at_end == s2.node_at_end {
                    return Err(err("crossover_shared", json!({ "trackId": id })));
                }
                let (e1, e2) = (edge(&ts[*t1], *b1), edge(&ts[*t2], *b2));
                let len = s1.length - e1 - e2;
                if len < 0.0 {
                    return Err(err("shared_short", json!({ "trackId": id })));
                }
                let (st1, st2) = (s2.station(e2), s1.station(e1));
                let radius = s1.radius_at(e1 + len / 2.0);
                ts[*t1].side_mut(*b1).boundary = st1;
                ts[*t2].side_mut(*b2).boundary = st2;
                shared.push(Shared {
                    a: (*t1, *b1),
                    b: (*t2, *b2),
                    len,
                    radius,
                });
            }
            _ => return Err(err("crossover_shared", json!({ "trackId": id }))),
        }
    }
    for (t, tu) in ts.iter().enumerate() {
        for before in [true, false] {
            let side = tu.side(before);
            let is_shared = shared.iter().any(|sh| sh.a == (t, before) || sh.b == (t, before));
            if !side.boundary.is_finite() {
                return Err(err("no_boundary", json!({ "trackId": side.track.get("id") })));
            }
            if !is_shared {
                let least = if before { 1.0 } else { tu.lds_x + 1.0 };
                let d = side.reach();
                if !(d >= least) || d > side.length + 0.01 {
                    return Err(err("boundary_close", json!({ "trackId": side.track.get("id"), "least": number(least) })));
                }
                // Not into another turnout's area: its heights stay.
                if d > side.room + 0.01 {
                    return Err(err("boundary_far", json!({ "trackId": side.track.get("id"), "most": number(side.room) })));
                }
            }
            // The points between the boundary and WA go: a locked one cannot.
            if let Some(p) = heights(&side.track)
                .iter()
                .find(|p| side.inside(station_of(p)) && get(p, "locked").and_then(Value::as_bool).unwrap_or(false))
            {
                return Err(err("locked", json!({ "trackId": side.track.get("id"), "station": number(station_of(p)) })));
            }
        }
    }
    if ts
        .iter()
        .any(|t| [0.0, t.lds_x, t.after.reach()].iter().any(|&x| !t.after.reference(x).is_finite()) || !t.before.reference(t.before.reach()).is_finite())
    {
        return Err(err("no_gradient", json!({})));
    }
    // The boundaries' lines, for an approach with little room to be met in the planes.
    let mut bounds = Vec::new();
    for (t, tu) in ts.iter().enumerate() {
        for before in [true, false] {
            if shared.iter().any(|sh| sh.a == (t, before) || sh.b == (t, before)) {
                continue;
            }
            let ap = approach_of(tu.side(before), edge(tu, before), 0.0, 0.0, before);
            let from = ap.blocks.iter().map(|&(u, t)| u + t).fold(0.0, f64::max).min(ap.len);
            bounds.push(Bound {
                side: (t, before),
                zb: ap.zb,
                gb: ap.gb,
                from,
                len: ap.len,
            });
        }
    }
    Ok(Group { ts, conns, shared, bounds })
}

/// The approach of one side, the turnout's plane at its edge.
fn approach_of<'a>(side: &'a Side, edge: f64, ze: f64, g_x: f64, before: bool) -> Approach<'a> {
    let h = heights(&side.track);
    let reach = side.reach();
    let sb = side.boundary;
    // Along u the stations run towards WA where WA is the track's end.
    let toward = if side.node_at_end { 1.0 } else { -1.0 };
    let gb = toward * tangent_slope(h, sb, side.node_at_end).unwrap_or(0.0);
    let zb = tangent_at(h, sb).unwrap_or_else(|| side.now(reach));
    // x runs away from WA on the main route, towards it before WA; u towards the turnout.
    let gp = if before { g_x } else { -g_x };
    let blocks = points_of(h)
        .into_iter()
        .filter_map(|(s, change, rv)| {
            let d = side.distance(s);
            let t = rv * change.abs() / 2.0;
            (d >= reach - 0.01 && t > 0.0 && d - t < reach).then_some((reach - d, t))
        })
        .collect();
    Approach {
        side,
        len: reach - edge,
        zb,
        gb,
        ze,
        gp,
        blocks,
    }
}

/// What a track gets written: the sides of turnouts on it (their points between boundary and WA go), the points put
/// in, and the ends at WA, whose angle is read from the heights.
struct Edit<'a> {
    sides: Vec<&'a Side>,
    add: Vec<Value>,
    wa_ends: Vec<&'static str>,
}

/// A track's heights written: its points beyond every boundary as they were, those put in, each WA end's angle as
/// the heights give it.
fn rewritten(track: &Value, e: &Edit) -> Vec<Value> {
    let mut pts: Vec<Value> = heights(track)
        .iter()
        .filter(|p| !e.sides.iter().any(|s| s.inside(station_of(p))))
        .cloned()
        .collect();
    for q in &e.add {
        pts.retain(|p| (station_of(p) - station_of(q)).abs() >= 0.01);
        pts.push(q.clone());
    }
    pts.sort_by(|a, b| station_of(a).total_cmp(&station_of(b)));
    for end in &e.wa_ends {
        if let Some(a) = end_angle(&pts, end) {
            let i = if *end == "END" { pts.len() - 1 } else { 0 };
            pts[i]["angle"] = number(a);
        }
    }
    pts
}

/// The new points of an approach on its side's track, each with the Regelwert as its curve.
fn knot_points(side: &Side, ap: &Approach, knots: &[Knot]) -> Vec<Value> {
    knots
        .iter()
        .filter(|q| q.change.abs() > 1e-7)
        .map(|q| {
            let d = ap.d(q.u);
            let mut p = json!({ "station": number(round_station(side.station(d))), "z": number(round_height(q.z)) });
            if q.change.abs() >= FREE_CHANGE {
                p["rv"] = number(js_round(side.radius_at(d).max(MIN_CURVE / q.change.abs()).min(MAX_RADIUS)));
            }
            p
        })
        .collect()
}

/// The heights of a crossover's turnout area worked out anew (see the module) — with every crossover that shares a
/// track with it — in [`VARIANTS`] variants, judged by the lifts asked: `{ heights, report, variant, worst,
/// variants: [the best], tried, kept }` or `{ error, detail }`. What workers share out — the variants judged before
/// by their planes ([`turnout_area_planes`]), then the most promising worked out whole ([`next_variants`],
/// [`turnout_area_variant`]), brought together by [`best_variants`] — here one after the other: first the variant
/// that holds nothing whole, its coupled tracks coupled in the planes of all ([`coupled_of`]).
pub fn turnout_area(tracks: &[Value], switches: &[Value], ask: &Ask, o: &SleeperOptions) -> Value {
    // The first variant, holding nothing, whole: which tracks it couples, the others' planes are worked out with.
    let first = turnout_area_variant(tracks, switches, ask, o, 0);
    let hint = coupled_of(&first);
    let part = turnout_area_planes(tracks, switches, ask, o, 0, VARIANTS, hint.as_deref());
    if part.get("error").and_then(Value::as_str).is_some() {
        return part;
    }
    let planes = vec![part];
    let mut results = vec![first];
    for i in next_variants(&planes, &results, MAX_WHOLE) {
        results.push(turnout_area_variant(tracks, switches, ask, o, i));
    }
    best_variants(&planes, &results)
}

/// How many base variants — each its own height of the turnouts at the ldS —…
pub const BASES: usize = 50;
/// …and how many variants of each — each its own height of the turnouts at WA, and every other a change in them
/// where that is allowed —: so many variants a turnout area is worked out in.
pub const SUBS: usize = 20;
pub const VARIANTS: usize = BASES * SUBS;
/// How many of the best variants are handed back…
pub const SHOWN: usize = 3;
/// …of how many, the most promising by their planes, worked out whole.
pub const MAX_WHOLE: usize = 30;
/// How much more a turnout's lift may be than allowed and still keep it [m].
const LIFT_KEPT: f64 = 0.0005;
/// What a variant's heights at the ldS and WA weigh against the heights as they are: they come first.
const TARGET: f64 = 100_000.0;
/// A variant's height of a turnout at the ldS or WA against the heights as they are: the same in so many of them…
const SAME: f64 = 0.1;
/// …else above or below by from this [m] to as much as is asked that way, evenly on a log scale.
const LEAST: f64 = 0.001;
/// Two variants whose turnouts lie within this of each other at WA and at the ldS are alike [m]: one is shown.
const ALIKE: f64 = 0.005;
/// The bases of the Halton sequence the variants are drawn from, one per turnout.
const PRIMES: [u64; 24] = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89];

/// The k-th number of the Halton sequence to `base`, in [0, 1).
fn halton(mut k: u64, base: u64) -> f64 {
    let (mut f, mut r) = (1.0, 0.0);
    while k > 0 {
        f /= base as f64;
        r += f * (k % base) as f64;
        k /= base;
    }
    r
}

/// `u` in [0, 1) as an offset either way: none below `SAME`, else up by `LEAST` to `up` or down by `LEAST` to `down`,
/// on a log scale — where one way allows less than `LEAST`, all the other way.
fn spread(u: f64, (up, down): (f64, f64)) -> f64 {
    if u < SAME || (up < LEAST && down < LEAST) {
        return 0.0;
    }
    let w = (u - SAME) / (1.0 - SAME);
    let (sign, most, v) = if down < LEAST {
        (1.0, up, w)
    } else if up < LEAST {
        (-1.0, down, w)
    } else if w < 0.5 {
        (-1.0, down, w * 2.0)
    } else {
        (1.0, up, w * 2.0 - 1.0)
    };
    sign * LEAST * (most / LEAST).powf(v)
}

/// What variant `i` holds the planes of group `g` to: base variant `i / SUBS` a height of each turnout at the ldS —
/// the first none, each other its own against the heights as they are ([`spread`] of a Halton sequence, one prime
/// per turnout: evenly over every combination, the same each time) —, its variant `i % SUBS` a height of each
/// turnout at WA — the first none, the others the same way —; where a change in the turnouts is allowed, every height
/// twice, the second with a change from the first. The heights are drawn from no further than the lifts asked: a
/// turnout further off would not keep them; the search itself is not held to the lifts (as far as `NO_LIMIT`) — they
/// judge the variants. Returns the hold and, for the answer, `{ index, base, sub, lds, wa, bend }` (the offsets [m],
/// null where none).
fn variant_hold(i: usize, g: &Group, ask: &Ask) -> (Hold, Value) {
    let (b, s) = (i / SUBS, i % SUBS);
    let (k, bend) = if ask.bend { (s / 2, s % 2 == 1) } else { (s, false) };
    let n = g.ts.len();
    let lds: Vec<Option<f64>> =
        g.ts.iter()
            .enumerate()
            .map(|(t, tu)| (b > 0).then(|| spread(halton(b as u64, PRIMES[t % PRIMES.len()]), tu.lift)))
            .collect();
    let wa: Vec<Option<f64>> =
        g.ts.iter()
            .enumerate()
            .map(|(t, tu)| (k > 0).then(|| spread(halton(k as u64, PRIMES[(n + t) % PRIMES.len()]), tu.lift)))
            .collect();
    let hold = Hold {
        lifts: vec![(NO_LIMIT, NO_LIMIT); n],
        lds: g.ts.iter().zip(&lds).map(|(tu, d)| d.map(|d| tu.after.reference(tu.lds_x) + d)).collect(),
        wa: g.ts.iter().zip(&wa).map(|(tu, d)| d.map(|d| tu.after.reference(0.0) + d)).collect(),
        bend,
        straight: false,
        bias: vec![0.0; g.conns.len()],
    };
    let list = |v: &[Option<f64>]| v.iter().map(|x| x.map_or(Value::Null, number)).collect::<Vec<_>>();
    (
        hold,
        json!({ "index": i, "base": b, "sub": s, "lds": list(&lds), "wa": list(&wa), "bend": bend }),
    )
}

/// The variants `from`…`to` (of [`VARIANTS`]) judged by their planes ([`variant_hold`]) and the lifts asked:
/// `{ variants: [{ index, keeps, excess, bound, lifts: [[up, down]], at: [[wa, lds]] }], asked, switchIds, error }`.
/// A variant `keeps` the lifts asked where its turnouts are raised and lowered no more than that (`excess`, how much
/// more the most is [m]); its deviation is no less than how far its turnouts lie from the heights as they are
/// (`bound`, m) — the planes are the cheap step, the approaches the dear one. A variant whose planes are not found
/// says so (`{ index, error }`), the first's error under `error`.
///
/// Where an approach finds no room, the search couples its track (see [`solve_group`]), and the planes come out
/// otherwise: `coupled`, which tracks the first variant worked out whole coupled in the end ([`coupled_of`]), are
/// coupled here from the first.
pub fn turnout_area_planes(tracks: &[Value], switches: &[Value], ask: &Ask, o: &SleeperOptions, from: usize, to: usize, coupled: Option<&[bool]>) -> Value {
    let g = match group_of(tracks, switches, ask, o) {
        Ok(g) => g,
        Err(e) => return e,
    };
    let asked: Vec<(f64, f64)> = g.ts.iter().map(|t| t.lift).collect();
    let pair = |p: &[(f64, f64)]| p.iter().map(|l| json!([number(l.0), number(l.1)])).collect::<Vec<_>>();
    let first = coupled_first(&g);
    let coupled: Vec<bool> = match coupled {
        Some(c) if c.len() == first.len() => first.iter().zip(c).map(|(a, b)| *a || *b).collect(),
        _ => first,
    };
    let mut error = Value::Null;
    let variants: Vec<Value> = (from..to.min(VARIANTS))
        .map(|i| {
            let (hold, _) = variant_hold(i, &g, ask);
            let mut bend = vec![hold.bend && ask.bend; g.ts.len()];
            let mut found = planes_within(&g, ask, &hold, &coupled, &bend);
            if found.is_err() && ask.bend && !hold.bend {
                bend = vec![true; g.ts.len()];
                found = planes_within(&g, ask, &hold, &coupled, &bend);
            }
            let (p, v, _) = match found {
                Ok(s) => s,
                Err(b) => {
                    if error.is_null() {
                        error = err(
                            "plane",
                            json!({ "broken": broken_json(&b), "switches": g.ts.iter().map(Turnout::name).collect::<Vec<_>>() }),
                        );
                    }
                    return json!({ "index": i, "error": "plane" });
                }
            };
            let done: Vec<(f64, f64)> = g.ts.iter().enumerate().map(|(t, tu)| lift_range(&p, &v, t, tu)).collect();
            let excess = done
                .iter()
                .zip(&asked)
                .map(|(d, a)| (d.0 - a.0).max(d.1 - a.1))
                .fold(f64::NEG_INFINITY, f64::max);
            let bound = g.ts.iter().enumerate().map(|(t, tu)| worst_lift(&p, &v, t, tu)).fold(0.0, f64::max);
            let at: Vec<(f64, f64)> =
                g.ts.iter()
                    .enumerate()
                    .map(|(t, tu)| {
                        let shift = |x: f64| p.main(t, x).at(&v) - tu.after.reference(x);
                        (shift(0.0), shift(tu.lds_x))
                    })
                    .collect();
            json!({ "index": i, "keeps": excess <= LIFT_KEPT, "excess": number(excess), "bound": number(bound), "lifts": pair(&done), "at": pair(&at) })
        })
        .collect();
    json!({
        "variants": variants, "asked": pair(&asked),
        "switchIds": g.ts.iter().map(|t| t.sw.get("switchId").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
        "error": error,
    })
}

/// Variant `i` of [`turnout_area`] worked out whole ([`variant_hold`]), finely adjusted where a connection would
/// kink as written (see [`written_kinks`]): its answer with `variant: { index, base, sub, lds, wa, bend, adjusted }`,
/// the kinks left (`kinks: [{ trackId, station, change }]`, ‰), whether
/// its turnouts keep the lifts asked (`keeps`) and its largest deviation (`worst`, m); its turnouts' `allowedUp` and
/// `allowedDown` are those asked.
pub fn turnout_area_variant(tracks: &[Value], switches: &[Value], ask: &Ask, o: &SleeperOptions, i: usize) -> Value {
    let i = i.min(VARIANTS - 1);
    let g = match group_of(tracks, switches, ask, o) {
        Ok(g) => g,
        Err(e) => return e,
    };
    let (hold, mut which) = variant_hold(i, &g, ask);
    let keeps_of = |r: &Value| {
        r.get("error").is_none()
            && r["report"]["turnouts"].as_array().is_some_and(|ts| {
                ts.iter().zip(&g.ts).all(|(t, tu)| {
                    t["liftUp"].as_f64().is_some_and(|u| u <= tu.lift.0 + LIFT_KEPT) && t["liftDown"].as_f64().is_some_and(|d| d <= tu.lift.1 + LIFT_KEPT)
                })
            })
    };
    let mut r = solve_group(&g, ask, &hold, &mut Memo::new());
    // The fine adjustment. A connection is written as its turnouts hold it (`turnout_gradient_updates`): from each WA
    // to the ldS in the plane of the main route's sleepers, the cant's share with it — which the planes read only
    // near enough. Where it would kink as written — its gradient changing at a point without a curve —, the planes
    // are worked out again, that connection's change set off by what was found (`Hold::bias`), until it runs on
    // straight. A connection that changes between the ldS by less than a curve can be written for (HP.AR.01) is
    // then held straight from ldS to ldS. Either is taken only where it still keeps the lifts asked.
    let mut found = written_kinks(tracks, switches, o, &g, &r);
    let mut adjusted = false;
    for straight in [false, true] {
        if found.is_empty() {
            break;
        }
        let mut h = Hold { straight, ..hold.clone() };
        for _ in 0..FINE_PASSES {
            let at_meet: Vec<(usize, f64)> = found.iter().filter(|k| k.at_meet).map(|k| (k.conn, k.change)).collect();
            if at_meet.is_empty() && !straight {
                break;
            }
            for (c, d) in at_meet {
                h.bias[c] += d / 1000.0;
            }
            let again = solve_group(&g, ask, &h, &mut Memo::new());
            if !keeps_of(&again) {
                break;
            }
            let left = written_kinks(tracks, switches, o, &g, &again);
            if left.len() > found.len() || (left.len() == found.len() && worst_kink(&left) >= worst_kink(&found)) {
                break;
            }
            (r, found, adjusted) = (again, left, true);
            if found.is_empty() {
                break;
            }
        }
    }
    let keeps = keeps_of(&r);
    if let Some(m) = which.as_object_mut() {
        m.insert("adjusted".into(), Value::Bool(adjusted));
    }
    if let Some(m) = r.as_object_mut() {
        m.insert(
            "kinks".into(),
            Value::Array(
                found
                    .iter()
                    .map(|k| json!({ "trackId": g.conns[k.conn].id, "station": number(k.station), "change": number(k.change) }))
                    .collect(),
            ),
        );
    }
    let worst = r
        .pointer("/report/tracks")
        .and_then(Value::as_array)
        .map(|ts| ts.iter().filter_map(|t| t["maxDeviation"].as_f64()).fold(0.0, f64::max));
    if let Some(m) = r.as_object_mut() {
        m.insert("variant".into(), which);
        m.insert("keeps".into(), Value::Bool(keeps));
        m.insert("worst".into(), worst.map_or(Value::Null, number));
    }
    r
}

/// Which variants to work out whole next, at most `n`, of the variants judged by their planes
/// ([`turnout_area_planes`], in parts) and those worked out whole so far (`results`, [`turnout_area_variant`]): of
/// those whose planes keep the lifts asked, the ones that promise the least deviation (`bound`) first, none alike one
/// worked out already or another of them — [`MAX_WHOLE`] in all.
pub fn next_variants(planes: &[Value], results: &[Value], n: usize) -> Vec<usize> {
    let left = MAX_WHOLE.saturating_sub(results.len()).min(n);
    let all: Vec<&Value> = planes.iter().flat_map(|p| p["variants"].as_array().into_iter().flatten()).collect();
    let done: Vec<u64> = results.iter().filter_map(|r| r["variant"]["index"].as_u64()).collect();
    let at = |v: &Value| -> Vec<f64> {
        v["at"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|p| [p[0].as_f64().unwrap_or(0.0), p[1].as_f64().unwrap_or(0.0)])
            .collect()
    };
    let alike = |a: &[f64], b: &[f64]| a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() < ALIKE);
    let mut taken: Vec<Vec<f64>> = all
        .iter()
        .filter(|v| v["index"].as_u64().is_some_and(|i| done.contains(&i)))
        .map(|v| at(v))
        .collect();
    let bound = |v: &Value| v["bound"].as_f64().unwrap_or(f64::INFINITY);
    let mut open: Vec<&Value> = all
        .into_iter()
        .filter(|v| v["keeps"] == true && v["index"].as_u64().is_some_and(|i| !done.contains(&i)))
        .collect();
    open.sort_by(|a, b| bound(a).total_cmp(&bound(b)).then(a["index"].as_u64().cmp(&b["index"].as_u64())));
    let mut picked = Vec::new();
    for v in open {
        if picked.len() == left {
            break;
        }
        let a = at(v);
        if taken.iter().any(|t| alike(t, &a)) {
            continue;
        }
        taken.push(a);
        picked.extend(v["index"].as_u64().map(|i| i as usize));
    }
    picked
}

/// A kink of a connection as written: where its gradient changes at a point without a curve.
struct Kink {
    /// Which connection of the group.
    conn: usize,
    station: f64,
    /// By how much [‰].
    change: f64,
    /// Whether it lies where the connection's two halves meet (`at` of its report row).
    at_meet: bool,
}

/// A change of gradient below this is none [‰]: heights are written to the tenth of a millimetre.
const KINK: f64 = 0.02;
/// How often the fine adjustment works the planes out again at most.
const FINE_PASSES: usize = 4;

/// The kinks of answer `r`'s connections as they will be written: the tracks with its heights, each connection as its
/// turnouts hold it (`turnout_gradient_updates`, as the project does on every write), every point of it without a
/// curve whose gradient changes by more than `KINK`.
fn written_kinks(tracks: &[Value], switches: &[Value], o: &SleeperOptions, g: &Group, r: &Value) -> Vec<Kink> {
    let Some(heights) = r.get("heights").and_then(Value::as_object) else {
        return Vec::new();
    };
    let with: Vec<Value> = tracks
        .iter()
        .map(|t| match heights.get(&js_string(t.get("id"))) {
            Some(h) => {
                let mut t = t.clone();
                t["heights"] = h.clone();
                t
            }
            None => t.clone(),
        })
        .collect();
    let ids: Vec<String> = heights.keys().cloned().collect();
    let held = crate::gradient::turnout_gradient_updates(&with, switches, Some(&ids), o);
    let mut out = Vec::new();
    for (k, c) in g.conns.iter().enumerate() {
        let h = held
            .iter()
            .find(|(id, _)| js_string(Some(id)) == c.id)
            .map(|(_, h)| h.clone())
            .or_else(|| heights.get(&c.id).and_then(Value::as_array).cloned())
            .unwrap_or_default();
        let at = r
            .pointer("/report/connections")
            .and_then(Value::as_array)
            .and_then(|cs| cs.get(k))
            .and_then(|row| row["at"].as_f64());
        let grade = |a: &Value, b: &Value| (z_of(b).unwrap_or(0.0) - z_of(a).unwrap_or(0.0)) / (station_of(b) - station_of(a));
        for i in 1..h.len().saturating_sub(1) {
            if h[i].get("rv").and_then(Value::as_f64).is_some_and(|rv| rv > 0.0) {
                continue;
            }
            let change = (grade(&h[i], &h[i + 1]) - grade(&h[i - 1], &h[i])) * 1000.0;
            if change.abs() > KINK {
                let station = station_of(&h[i]);
                out.push(Kink {
                    conn: k,
                    station,
                    change,
                    at_meet: at.is_some_and(|a| (a - station).abs() < 1.0),
                });
            }
        }
    }
    out
}

/// The largest of `kinks` [‰].
fn worst_kink(kinks: &[Kink]) -> f64 {
    kinks.iter().map(|k| k.change.abs()).fold(0.0, f64::max)
}

/// Of variants that keep the lifts, the [`SHOWN`] best: those without a kink (see [`written_kinks`]) before those with one,
/// then by their largest deviation — to the tenth of a millimetre, then the fewer new points, then the earlier —,
/// one of those alike left out (its turnouts within `ALIKE` of a better one's at WA and at the ldS).
fn ranked(mut all: Vec<Value>) -> Vec<Value> {
    let points = |r: &Value| {
        r["report"]["tracks"]
            .as_array()
            .map_or(0, |ts| ts.iter().filter_map(|t| t["newPoints"].as_u64()).sum::<u64>())
    };
    let index = |r: &Value| r["variant"]["index"].as_u64().unwrap_or(u64::MAX);
    let worst = |r: &Value| (r["worst"].as_f64().unwrap_or(f64::INFINITY) * 1e4).round();
    let kinked = |r: &Value| r["kinks"].as_array().is_some_and(|k| !k.is_empty());
    all.sort_by(|a, b| {
        kinked(a)
            .cmp(&kinked(b))
            .then(worst(a).total_cmp(&worst(b)))
            .then(points(a).cmp(&points(b)))
            .then(index(a).cmp(&index(b)))
    });
    let lifts = |r: &Value| -> Vec<f64> {
        r["report"]["turnouts"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|t| [t["liftWa"].as_f64().unwrap_or(0.0), t["liftLds"].as_f64().unwrap_or(0.0)])
            .collect()
    };
    let mut shown: Vec<Value> = Vec::new();
    for r in all {
        if shown.len() == SHOWN {
            break;
        }
        let l = lifts(&r);
        if shown.iter().any(|s| lifts(s).iter().zip(&l).all(|(a, b)| (a - b).abs() < ALIKE)) {
            continue;
        }
        shown.push(r);
    }
    shown
}

/// The answer of [`turnout_area`] from the planes of all variants and those worked out whole: the [`SHOWN`] best
/// that keep the lifts asked, the best as the answer (`heights`, `report`, `variant`, `worst`), all of them under
/// `variants`, best first; `tried` how many variants were worked out, `kept` how many keep the lifts by their planes.
/// Where none keeps them, `{ error: "lifts", detail: { switchIds, lift, need, worst } }` — `lift` those asked,
/// `need` how far the variant that came nearest raised and lowered each turnout, `worst` how far it lies from the
/// heights as they are at least —; where some did by their planes but none came to anything worked out whole, the
/// first of their errors; where no planes were found at all, that error.
pub fn best_variants(planes: &[Value], results: &[Value]) -> Value {
    if let Some(e) = planes.iter().find(|p| p.get("error").and_then(Value::as_str).is_some()) {
        return e.clone();
    }
    let all: Vec<&Value> = planes.iter().flat_map(|p| p["variants"].as_array().into_iter().flatten()).collect();
    let tried = all.len();
    let kept = all.iter().filter(|v| v["keeps"] == true).count();
    let shown: Vec<Value> = ranked(results.iter().filter(|r| r["keeps"] == true).cloned().collect())
        .into_iter()
        .map(|r| {
            let mut v = serde_json::Map::new();
            for key in ["heights", "report", "variant", "worst", "kinks"] {
                v.insert(key.into(), r[key].clone());
            }
            Value::Object(v)
        })
        .collect();
    let mut out = if let Some(first) = shown.first() {
        let mut best = first.clone();
        if let Some(m) = best.as_object_mut() {
            m.insert("variants".into(), Value::Array(shown));
        }
        best
    } else if let Some(e) = results.iter().find(|r| kept > 0 && r.get("error").is_some()) {
        let mut e = e.clone();
        if let Some(m) = e.as_object_mut() {
            for key in ["variant", "keeps", "worst"] {
                m.remove(key);
            }
        }
        e
    } else if let Some(near) = all.iter().filter(|v| v["excess"].is_number()).min_by(|a, b| {
        a["excess"]
            .as_f64()
            .unwrap_or(f64::INFINITY)
            .total_cmp(&b["excess"].as_f64().unwrap_or(f64::INFINITY))
    }) {
        let p = planes.iter().find(|p| p["switchIds"].is_array()).cloned().unwrap_or_default();
        err(
            "lifts",
            json!({ "switchIds": p["switchIds"], "lift": p["asked"], "need": near["lifts"], "worst": near["bound"] }),
        )
    } else {
        planes
            .iter()
            .find_map(|p| p["error"].is_object().then(|| p["error"].clone()))
            .unwrap_or_else(|| err("no_variant", json!({})))
    };
    if let Some(m) = out.as_object_mut() {
        m.insert("tried".into(), json!(tried));
        m.insert("kept".into(), json!(kept));
    }
    out
}

/// Which tracks a variant worked out whole coupled in the end, for the planes of the others
/// ([`turnout_area_planes`]).
pub fn coupled_of(whole: &Value) -> Option<Vec<bool>> {
    whole.pointer("/report/coupled")?.as_array()?.iter().map(Value::as_bool).collect()
}

/// Which tracks couple from the first (see [`solve_group`]): a shared track too short for its approach to find room,
/// an approach too short for two knots.
fn coupled_first(g: &Group) -> Vec<bool> {
    let mut coupled: Vec<bool> = g.shared.iter().map(|sh| sh.len < COUPLE_BELOW).collect();
    coupled.extend(g.bounds.iter().map(|bd| bd.len - bd.from < 2.0 * PAD));
    coupled
}

/// What the approaches came to, by what they were asked: a variant whose planes come out as another's has its
/// approaches as that one's, without solving them again.
type Memo = std::collections::HashMap<(String, bool, [i64; 5], usize), Result<Vec<Knot>, Broken>>;

/// One run of the search for the group `g`, its planes held as `hold` says (see [`variant_hold`]).
fn solve_group(g: &Group, ask: &Ask, hold: &Hold, memo: &mut Memo) -> Value {
    let ts = &g.ts;

    // 1. The planes: each crossover in one plane where the lifts allow it; else, where its ldS lie far enough
    // apart, a change between them.
    let lifts = hold.lifts.clone();
    // A shared track short enough couples its two planes from the first: an approach finds little room on it.
    // A longer one is coupled once its approach finds none between planes worked out apart. An approach too short
    // for two knots meets its boundary in the planes from the first (a short track between two toes, worked out
    // alone); a longer one once it finds no room between the planes and its boundary.
    let mut coupled = coupled_first(g);
    // Straight from WA to the ldS where that keeps the lifts; else, where allowed, a change in the turnouts — from the
    // first where the variant asks for one.
    let mut bend = vec![hold.bend && ask.bend; ts.len()];
    // An approach that found no room between its plane and its boundary, while the planes are tried with the two met:
    // what is said where they cannot be.
    let mut pending: Option<Value> = None;
    let done_planes = 'planes: loop {
        let (planes, v, ones) = match planes_within(g, ask, hold, &coupled, &bend) {
            Ok(s) => {
                pending = None;
                s
            }
            Err(_) if ask.bend && bend.iter().any(|b| !b) => {
                bend = vec![true; ts.len()];
                continue 'planes;
            }
            Err(_) if pending.is_some() => return pending.unwrap_or_default(),
            Err(b) => {
                return err(
                    "plane",
                    json!({
                        "broken": broken_json(&b),
                        "switches": ts.iter().map(Turnout::name).collect::<Vec<_>>(),
                        "switchIds": ts.iter().map(|t| t.sw.get("switchId").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
                        "lift": lifts.iter().map(|l| json!([number(l.0), number(l.1)])).collect::<Vec<_>>(),
                    }),
                );
            }
        };
        let zw = |t: usize| planes.main(t, 0.0).at(&v);
        let gx = |t: usize| planes.grade(t).at(&v);
        let wa = |t: usize| planes.wa_grade(t).at(&v);

        // 3. The approaches, each on its own: the planes fixed. A shared track is one, from plane to plane.
        let mut edits: Vec<(String, Value, Edit)> = Vec::new();
        let edit_of = |edits: &mut Vec<(String, Value, Edit)>, side: &Side| -> usize {
            let id = side.id();
            if let Some(i) = edits.iter().position(|e| e.0 == id) {
                return i;
            }
            edits.push((
                id,
                side.track.clone(),
                Edit {
                    sides: Vec::new(),
                    add: Vec::new(),
                    wa_ends: Vec::new(),
                },
            ));
            edits.len() - 1
        };
        let mut report = Vec::new();
        let mut shared_report = Vec::new();
        // Per report row: (row, turnout, side, from, to — metres from WA) where its deviation is read.
        let mut deviations: Vec<(usize, usize, bool, f64, f64)> = Vec::new();
        let mut done: Vec<(usize, bool)> = Vec::new();
        for (t, tu) in ts.iter().enumerate() {
            for before in [true, false] {
                let side = tu.side(before);
                let i = edit_of(&mut edits, side);
                edits[i].2.sides.push(side);
                edits[i]
                    .2
                    .add
                    .push(json!({ "station": number(side.station(0.0)), "z": number(round_height(zw(t))) }));
                edits[i].2.wa_ends.push(if side.node_at_end { "END" } else { "BEGIN" });
                if !before {
                    edits[i].2.add.extend(knee_point(&planes, &v, t, tu, false));
                }
                if done.contains(&(t, before)) {
                    continue;
                }
                let e = edge(tu, before);
                // At WA the gradient there, a change in the turnout taken; at the ldS the plane.
                let (ze, g_e) = if before { (zw(t), wa(t)) } else { (planes.at(t, e).at(&v), gx(t)) };
                let mut ap = approach_of(side, e, ze, g_e, before);
                let k_sh = g.shared.iter().position(|sh| sh.a == (t, before) || sh.b == (t, before));
                let sh = k_sh.map(|k| &g.shared[k]);
                if let Some(sh) = sh {
                    // From the other turnout's plane: its line at its edge, along u.
                    let (o_t, o_b) = if sh.a == (t, before) { sh.b } else { sh.a };
                    let o_e = edge(&ts[o_t], o_b);
                    (ap.zb, ap.gb) = if o_b { (zw(o_t), -wa(o_t)) } else { (planes.at(o_t, o_e).at(&v), gx(o_t)) };
                    ap.blocks = Vec::new();
                    done.push((o_t, o_b));
                }
                // Where the approach is not on a shared track: its boundary, which the planes may be made to meet.
                let k_held = match k_sh {
                    Some(k) => Some(k),
                    None => g.bounds.iter().position(|bd| bd.side == (t, before)).map(|k| g.shared.len() + k),
                };
                let q = |x: f64| (x * 1e7).round() as i64;
                let key = (side.id(), before, [q(ap.len), q(ap.zb), q(ap.gb), q(ap.ze), q(ap.gp)], ap.blocks.len());
                let solved = match memo.get(&key) {
                    Some(k) => k.clone(),
                    None => {
                        let k = ap.solve(ask);
                        memo.insert(key, k.clone());
                        k
                    }
                };
                let knots = match solved {
                    Ok(k) => k,
                    // No room between planes worked out apart — or between a plane and its boundary —: they are
                    // coupled across this track, and worked out again.
                    Err(b) if k_held.is_some_and(|k| !coupled[k]) => {
                        let k = k_held.unwrap_or_default();
                        coupled[k] = true;
                        if k >= g.shared.len() {
                            pending = Some(err(
                                "approach",
                                json!({ "trackId": side.track.get("id"), "broken": broken_json(&b), "length": number(ap.len) }),
                            ));
                        }
                        continue 'planes;
                    }
                    Err(b) => {
                        return err(
                            "approach",
                            json!({ "trackId": side.track.get("id"), "broken": broken_json(&b), "length": number(ap.len) }),
                        );
                    }
                };
                // Along the approach the deviation is read off the gradient as written, its curves and all, once
                // every track has it (below): the knots alone are its tangents, which lie off a curve by up to
                // T² / 2R. Here what the turnouts add.
                let mut worst = 0.0f64;
                deviations.push((report.len(), t, before, ap.d(ap.len), ap.d(0.0)));
                if !before {
                    worst = worst.max(worst_lift(&planes, &v, t, tu));
                }
                if let Some(sh) = sh {
                    let (_, change, _, mode) = shared_link(&planes, g, sh, ask);
                    let (o_t, o_b) = if sh.a == (t, before) { sh.b } else { sh.a };
                    if !o_b {
                        worst = worst.max(worst_lift(&planes, &v, o_t, &ts[o_t]));
                    }
                    shared_report
                        .push(json!({ "trackId": side.track.get("id"), "length": number(sh.len), "mode": mode, "change": number(change.at(&v) * 1000.0), "coupled": coupled[k_sh.unwrap_or_default()] }));
                }
                report.push(json!({
                    "trackId": side.track.get("id"), "name": side.track.get("name"),
                    "newPoints": knots.iter().filter(|q| q.change.abs() > 1e-7).count(),
                    "maxDeviation": number(worst), "shared": sh.is_some(),
                }));
                let mut add = knot_points(side, &ap, &knots);
                // The boundary: a point on the gradient as it is, unless one is there or a curve of it runs through.
                if sh.is_none() {
                    let h = heights(&side.track);
                    let sb = side.boundary;
                    let near = h.iter().any(|p| (station_of(p) - sb).abs() < 0.01);
                    if !near && !ap.blocks.iter().any(|&(u, t)| -u < t) {
                        if let Some(z) = tangent_at(h, sb) {
                            add.push(json!({ "station": number(round_station(sb)), "z": number(round_height(z)) }));
                        }
                    }
                }
                edits[i].2.add.extend(add);
            }
        }
        break 'planes (planes, v, ones, edits, report, shared_report, deviations);
    };
    let (planes, v, ones, edits, mut report, shared_report, deviations) = done_planes;
    let zw = |t: usize| planes.main(t, 0.0).at(&v);
    let gx = |t: usize| planes.grade(t).at(&v);
    let mut out = serde_json::Map::new();
    for (id, track, e) in &edits {
        out.insert(id.clone(), Value::Array(rewritten(track, e)));
    }
    // The deviation along each approach: the new gradient with its curves against the heights kept near.
    for &(row, t, before, from, to) in &deviations {
        let side = ts[t].side(before);
        let Some(h) = out.get(&side.id()).and_then(Value::as_array) else {
            continue;
        };
        let (lo, hi) = (from.min(to), from.max(to));
        let steps = ((hi - lo) / SAMPLE).ceil().max(1.0) as usize;
        let along = (0..=steps)
            .filter_map(|j| {
                let d = lo + (hi - lo) * j as f64 / steps as f64;
                Some((gradient_at(h, side.station(d))? - side.reference(d)).abs())
            })
            .filter(|x| x.is_finite())
            .fold(0.0, f64::max);
        let had = report[row]["maxDeviation"].as_f64().unwrap_or(0.0);
        report[row]["maxDeviation"] = number(had.max(along));
    }

    // 2. The connections: WA, ldS, the change between them, ldS, WA — where the ldS overlap, WA and WA.
    let mut connections = Vec::new();
    for (k, (c, one)) in g.conns.iter().zip(&ones).enumerate() {
        let link = link_of(&planes, ts, c, ask, *one);
        let (tf, tsd) = (&ts[link.first], &ts[link.second]);
        let (s1, s2) = (link.s1, link.s2);
        let change = link.change.at(&v) + hold.bias.get(k).copied().unwrap_or(0.0);
        let (z1, z2, g1) = (link.z1.at(&v), link.z2.at(&v), link.g1.at(&v));
        let mid = (s1 + s2) / 2.0;
        let mut conn_pts = vec![json!({ "station": number(tf.c_wa), "z": number(round_height(zw(link.first))) })];
        if s2 - s1 > 0.01 {
            conn_pts.push(json!({ "station": number(round_station(s1)), "z": number(round_height(z1)) }));
            if change.abs() > 1e-7 && link.mode != "plane" {
                let mut p = json!({ "station": number(round_station(mid)), "z": number(round_height(z1 + g1 * (mid - s1))) });
                if change.abs() >= FREE_CHANGE {
                    let r = per_track(ask.radius, &c.id, ask.default_radius);
                    p["rv"] = number(js_round(r.max(MIN_CURVE / change.abs()).min(MAX_RADIUS)));
                }
                conn_pts.push(p);
            }
            conn_pts.push(json!({ "station": number(round_station(s2)), "z": number(round_height(z2)) }));
        }
        conn_pts.push(json!({ "station": number(tsd.c_wa), "z": number(round_height(zw(link.second))) }));
        // A change in a turnout carried onto the connection on its sleeper: the main route's height, the cant's share.
        for t in [link.first, link.second] {
            conn_pts.extend(knee_point(&planes, &v, t, &ts[t], true));
        }
        conn_pts.sort_by(|a, b| station_of(a).total_cmp(&station_of(b)));
        let last = conn_pts.len() - 1;
        for (i, end) in [(0usize, "BEGIN"), (last, "END")] {
            if let Some(a) = end_angle(&conn_pts, end) {
                conn_pts[i]["angle"] = number(a);
            }
        }
        out.insert(c.id.clone(), Value::Array(conn_pts));
        let _ = c.c_len;
        connections.push(json!({
            "trackId": c.id, "from": number(s1), "to": number(s2), "apart": number(s2 - s1),
            "mode": link.mode, "grade": number(g1 * 1000.0), "change": number(change * 1000.0),
            "gradeTo": number(link.g2.at(&v) * 1000.0), "at": number(mid),
        }));
    }
    json!({
        "heights": Value::Object(out),
        "report": {
            "tracks": report,
            "turnouts": ts.iter().enumerate().map(|(t, tu)| {
                let shift = |x: f64| planes.main(t, x).at(&v) - tu.after.reference(x);
                let d = planes.bend(t).at(&v);
                json!({
                    "switchId": tu.sw.get("switchId"), "name": tu.name(),
                    "grade": number(gx(t) * 1000.0), "lineGrade": number(tu.line_grade() * 1000.0),
                    "liftWa": number(shift(0.0)), "liftLds": number(shift(tu.lds_x)),
                    "maxLift": number(worst_lift(&planes, &v, t, tu)), "allowedUp": number(tu.lift.0), "allowedDown": number(tu.lift.1),
                    "liftUp": number(lift_range(&planes, &v, t, tu).0), "liftDown": number(lift_range(&planes, &v, t, tu).1),
                    // A gradient change in the turnout (HP.AR.06): how far from WA, by how much [‰].
                    "bends": if d.abs() > 1e-7 { json!([{ "at": number(tu.knee()), "change": number(d * 1000.0) }]) } else { json!([]) },
                })
            }).collect::<Vec<_>>(),
            "connections": connections,
            "shared": shared_report,
            "switches": ts.iter().map(|t| t.sw.get("switchId").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>(),
            // Which tracks were coupled in the end: the shared ones, then the approaches with a boundary.
            "coupled": coupled,
        },
    })
}

/// The point of a change in turnout t on its main route — or, `on_connection`, on the connection on the same
/// sleeper, the cant's share added —, with its curve; none where it lies straight.
fn knee_point(p: &Planes, v: &[f64], t: usize, tu: &Turnout, on_connection: bool) -> Option<Value> {
    let d = p.bend(t).at(v);
    if d.abs() <= 1e-7 {
        return None;
    }
    let (x, z) = (tu.knee(), p.main(t, tu.knee()).at(v));
    let (station, z) = if on_connection {
        let (b, add) = tu.on_branch(x)?;
        (b, z + add)
    } else {
        (tu.after.station(x), z)
    };
    let mut point = json!({ "station": number(round_station(station)), "z": number(round_height(z)) });
    if d.abs() >= FREE_CHANGE {
        point["rv"] = number(p.written(t, d));
    }
    Some(point)
}

/// How far turnout t lies from the heights as they are, at the most, from WA to the ldS — the curve of a change in
/// it included.
/// How far a turnout is raised at most and lowered at most from WA to the ldS [m], each ≥ 0.
fn lift_range(p: &Planes, v: &[f64], t: usize, tu: &Turnout) -> (f64, f64) {
    let d = p.bend(t).at(v);
    let steps = (tu.lds_x / LIFT_SAMPLE).ceil().max(1.0) as usize;
    (0..=steps).fold((0.0f64, 0.0f64), |(up, down), k| {
        let x = tu.lds_x * k as f64 / steps as f64;
        let shift = p.main(t, x).at(v) + p.sag(t, d, x) - tu.after.reference(x);
        (up.max(shift), down.max(-shift))
    })
}

fn worst_lift(p: &Planes, v: &[f64], t: usize, tu: &Turnout) -> f64 {
    let d = p.bend(t).at(v);
    let steps = (tu.lds_x / LIFT_SAMPLE).ceil().max(1.0) as usize;
    (0..=steps)
        .map(|k| {
            let x = tu.lds_x * k as f64 / steps as f64;
            (p.main(t, x).at(v) + p.sag(t, d, x) - tu.after.reference(x)).abs()
        })
        .fold(0.0, f64::max)
}
