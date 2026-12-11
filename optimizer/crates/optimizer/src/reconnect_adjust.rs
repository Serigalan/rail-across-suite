// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Reconnecting with the neighbours adjusted — "Angrenzende Elemente
//! anpassen" in "Bestehende Elemente neu verbinden" (decision 0024).
//!
//! Two kinds of neighbour. **An arc beside the stretch** (any two clicks but
//! two straights): without it the arc stays on its circle, only where it ends
//! changes; with it the arc may take another radius within the range asked
//! for, its outer end staying where it is — where a transition leads into it
//! from the far side, that transition's far end stays (its point, its bearing
//! and the curvature there) and its length is free, its curvature at the arc
//! the arc's new one; where none does, the arc's outer end stays with its
//! bearing. **The curve beyond a straight clicked** (two straights clicked):
//! the arc before the departure's straight, or after the arrival's, with the
//! transition between it and the straight and the one leading into it from
//! the far side — their far end staying, the arc's radius within its range,
//! its length and both transitions' lengths free — so that the straight may
//! turn: its line is where that curve leaves it. A radius held (minimum =
//! maximum: "nur Übergangsbogen") keeps the far transition as it is; the arc
//! then only runs on or stops short on its circle, the transition to the
//! straight free.
//!
//! What is free besides — the radius of the arc the splice inserts, the
//! length of its transitions where they are fitted; between two straights the
//! arcs laid — is searched together with the neighbours' values, from the
//! best with the neighbours as they are, by least squares against the old
//! axis (Nelder–Mead), the radii rounded to whole metres and the lengths to
//! decimetres (beside an arc) or centimetres (beyond a straight, fitted again
//! with the radii held) at the end. Of the two — as they are (a radius outside its range
//! brought to the nearer end of it), adjusted — the better one is the answer,
//! with `reconnect.adjusted` naming each neighbour's radius, its arc's length,
//! its far transition's and the one to the straight.

use crate::geometry::{Profile, Pt, dir_of};
use crate::numerics::{NelderMead, nelder_mead};
use crate::poly::project;
use crate::reconnect::{Base, Cand, Clearance, Lengths, Level, Reference, Search, TOL_MISS, Tolerance, Variant, rank_answer};
use crate::reconnect::{RULE_PENALTY, chain_polyline, forbidden};
use crate::rules::Rules;
use crate::splice::{ArcJoin, El, Pick, Role, Solution, arc, point_on_arc, reversed_element, straight, transition};
use serde_json::{Value as Json, json};

/// What a candidate that cannot be built counts as, and what each metre a
/// radius lies outside its range — or a length below its shortest — adds to it.
pub(crate) const PENALTY: f64 = 1e3;
pub(crate) const MISS: f64 = 10.0;
/// A neighbour's transition at least this long [m]; its arc at least this long [m].
const RAMP_MIN: f64 = 1.0;
const ARC_MIN: f64 = 1.0;
/// The fit's evaluations at most, per free variable.
pub(crate) const EVALS_PER_DIM: usize = 120;

fn bad(what: &str) -> String {
    format!("invalid request: {what}")
}

fn ramp_of(raw: Option<&Json>, what: &str) -> Result<Option<(f64, Profile)>, String> {
    match raw.filter(|t| !t.is_null()) {
        None => Ok(None),
        Some(t) => {
            let length = t.get("length").and_then(Json::as_f64).filter(|l| *l > 0.0).ok_or_else(|| bad(what))?;
            let form = match t.get("form").and_then(Json::as_str).unwrap_or("clothoid") {
                "clothoid" => Profile::Clothoid,
                "bloss" => Profile::Bloss,
                _ => return Err(bad(what)),
            };
            Ok(Some((length, form)))
        }
    }
}

/// A neighbour that may be adjusted, as the request names it: the point that
/// stays (its bearing in travel, the radius there — None on a straight), the
/// far transition (its old length and form) or none, the arc's old radius
/// (signed), length and cant, the radius range; beyond a straight (`line`)
/// also the transition between the arc and the straight.
#[derive(Debug, Clone)]
pub struct Side {
    anchor: Pt,
    bearing: f64,
    anchor_r: Option<f64>,
    ramp: Option<(f64, Profile)>,
    arc_length: f64,
    r0: f64,
    r_min: f64,
    r_max: f64,
    line: bool,
    inner: Option<(f64, Profile)>,
    cant: f64,
    /// Beyond a straight with the radius held as asked ("nur Übergangsbogen"): the far transition stays as it is.
    hold_ramp: bool,
}

impl Side {
    /// A pick's `adjust`: {anchor: [e, n], anchorBearing, anchorRadius?,
    /// transition: {length, form}?, arcLength, rMin, rMax} — an arc's; a
    /// straight's adds {radius, cant, inner: {length, form}?}. None where absent.
    pub fn from_json(pick: &Json, radius: Option<f64>) -> Result<Option<Side>, String> {
        let Some(raw) = pick.get("adjust").filter(|a| !a.is_null()) else {
            return Ok(None);
        };
        let num = |k: &str| raw.get(k).and_then(Json::as_f64).filter(|v| v.is_finite());
        let line = radius.is_none();
        let r0 = match radius {
            Some(r) => r,
            None => num("radius").filter(|r| *r != 0.0).ok_or_else(|| bad("adjust radius"))?,
        };
        let anchor = raw
            .get("anchor")
            .and_then(Json::as_array)
            .and_then(|a| Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?)))
            .ok_or_else(|| bad("adjust anchor"))?;
        let (r_min, r_max) = (num("rMin").ok_or_else(|| bad("adjust rMin"))?, num("rMax").ok_or_else(|| bad("adjust rMax"))?);
        if !(r_min > 0.0 && r_max >= r_min) {
            return Err(bad("adjust rMin/rMax"));
        }
        Ok(Some(Side {
            hold_ramp: line && r_max - r_min <= 1e-9,
            anchor,
            bearing: num("anchorBearing").ok_or_else(|| bad("adjust anchorBearing"))?,
            anchor_r: num("anchorRadius").filter(|r| *r != 0.0),
            ramp: ramp_of(raw.get("transition"), "adjust transition")?,
            arc_length: num("arcLength").filter(|l| *l > 0.0).ok_or_else(|| bad("adjust arcLength"))?,
            r0,
            r_min,
            r_max,
            line,
            inner: if line { ramp_of(raw.get("inner"), "adjust inner")? } else { None },
            cant: num("cant").unwrap_or(0.0).abs(),
        }))
    }

    /// Beyond a straight, the curve that turns it.
    pub fn line(&self) -> bool {
        self.line
    }

    fn free_r(&self) -> bool {
        self.r_max - self.r_min > 1e-9
    }

    /// The far transition is free with the radius — beside an arc always, its only freedom where the radius is held.
    fn ramp_free(&self) -> bool {
        self.ramp.is_some() && !self.hold_ramp
    }

    /// As it is, the radius brought into its range.
    fn start(&self) -> SideValues {
        SideValues {
            r: self.r0.abs().clamp(self.r_min, self.r_max),
            ramp: self.ramp.map_or(0.0, |r| r.0),
            arc: self.arc_length,
            inner: self.inner.map_or(0.0, |r| r.0),
        }
    }
}

/// The two neighbours, either of them adjustable.
pub type Adjust = [Option<Side>; 2];

/// A neighbour's values: its radius magnitude, its far transition's length,
/// its arc's length and its transition to the straight (the last two beyond a straight).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct SideValues {
    r: f64,
    ramp: f64,
    arc: f64,
    inner: f64,
}

pub(crate) type Values = [SideValues; 2];

/// The neighbours as they are.
pub(crate) fn start_values(adjust: &Adjust) -> Values {
    [0, 1].map(|k| adjust[k].as_ref().map_or_else(SideValues::default, Side::start))
}

/// The variables of the neighbours as they start, and each one's step for the simplex.
pub(crate) fn start_x(adjust: &Adjust) -> (Vec<f64>, Vec<f64>) {
    x_of(adjust, &start_values(adjust))
}

/// The variables of the neighbours at `values`, and each one's step for the simplex.
pub(crate) fn x_of(adjust: &Adjust, values: &Values) -> (Vec<f64>, Vec<f64>) {
    let (mut x, mut step) = (Vec::new(), Vec::new());
    for (side, v) in adjust.iter().zip(values) {
        let Some(side) = side else { continue };
        let v = *v;
        if side.free_r() {
            x.push(v.r);
            step.push((v.r * 0.02).max(1.0));
        }
        if side.ramp_free() {
            x.push(v.ramp);
            step.push((v.ramp * 0.2).max(2.0));
        }
        if side.line {
            x.push(v.arc);
            step.push((v.arc * 0.05).max(2.0));
            if side.inner.is_some() {
                x.push(v.inner);
                step.push((v.inner * 0.2).max(2.0));
            }
        }
    }
    (x, step)
}

/// The neighbours' values from the variables — kept within their ranges —,
/// what leaving them costs, and how many variables they took.
pub(crate) fn values_of(adjust: &Adjust, x: &[f64]) -> (Values, f64, usize) {
    let mut out = start_values(adjust);
    let mut miss = 0.0;
    let mut i = 0;
    let mut take = |lo: f64, hi: f64, miss: &mut f64| -> f64 {
        let y = x[i];
        i += 1;
        let kept = if y.is_nan() { lo } else { y.clamp(lo, hi) };
        *miss += if y.is_nan() { PENALTY } else { (y - kept).abs() };
        kept
    };
    for (slot, side) in out.iter_mut().zip(adjust.iter()) {
        let Some(side) = side else { continue };
        if side.free_r() {
            slot.r = take(side.r_min, side.r_max, &mut miss);
        }
        if side.ramp_free() {
            slot.ramp = take(RAMP_MIN, f64::INFINITY, &mut miss);
        }
        if side.line {
            slot.arc = take(ARC_MIN, f64::INFINITY, &mut miss);
            if side.inner.is_some() {
                slot.inner = take(RAMP_MIN, f64::INFINITY, &mut miss);
            }
        }
    }
    (out, miss, i)
}

/// The neighbours with their radii held at `values`, rounded to whole metres within their ranges.
pub(crate) fn held_radii(adjust: &Adjust, values: &Values) -> Adjust {
    [0, 1].map(|k| {
        adjust[k].clone().map(|mut s| {
            let r = values[k].r.round().clamp(s.r_min.ceil(), s.r_max.floor().max(s.r_min.ceil()));
            (s.r_min, s.r_max) = (r, r);
            s
        })
    })
}

/// The neighbours' variables rounded: radii to whole metres within their ranges, lengths to centimetres.
pub(crate) fn rounded(adjust: &Adjust, x: &mut [f64]) {
    let dm = |v: f64, lo: f64| ((v * 100.0).round() / 100.0).max(lo);
    let mut i = 0;
    for side in adjust.iter().flatten() {
        if side.free_r() {
            x[i] = x[i].round().clamp(side.r_min.ceil(), side.r_max.floor().max(side.r_min.ceil()));
            i += 1;
        }
        if side.ramp_free() {
            x[i] = dm(x[i], RAMP_MIN);
            i += 1;
        }
        if side.line {
            x[i] = dm(x[i], ARC_MIN);
            i += 1;
            if side.inner.is_some() {
                x[i] = dm(x[i], RAMP_MIN);
                i += 1;
            }
        }
    }
}

/// Signed bearing change from `a` to `b` in degrees.
fn turn(a: f64, b: f64) -> f64 {
    (b - a + 180.0).rem_euclid(360.0) - 180.0
}

/// The arc of `signed_r` and `length` from `p` heading `bearing`, the way its bearing says.
fn arc_from(p: Pt, bearing: f64, length: f64, signed_r: f64, role: Role) -> Option<El> {
    let (q, _) = point_on_arc(p, bearing, length, signed_r);
    let el = arc(p, q, signed_r, role).ok()?;
    (turn(el.bearing, bearing).abs() < 1e-3).then_some(el)
}

/// The neighbour of side `k` (0 the departure, 1 the arrival) at `v`: the
/// pick the construction joins to and what is laid anew beyond it, in travel order.
pub(crate) fn rebuilt(base: &Pick, side: &Side, k: usize, v: SideValues) -> Option<(Pick, Vec<El>)> {
    let signed = v.r.copysign(side.r0);
    let role = if k == 0 { Role::DepBefore } else { Role::ArrAfter };
    let mut pick = base.clone();
    // Laid from the point that stays: forward for the departure, backwards for the arrival.
    let back = k == 1;
    let s = if back { -signed } else { signed };
    let (mut p, mut b) = (side.anchor, if back { side.bearing + 180.0 } else { side.bearing });
    let mut laid: Vec<El> = Vec::new();
    if let Some((_, form)) = side.ramp {
        let t = transition(p, b, v.ramp, side.anchor_r.map(|r| if back { -r } else { r }), Some(s), form, None, None);
        (p, b) = (t.end, t.end_bearing());
        laid.push(t);
    }
    if side.line {
        let a = arc_from(p, b, v.arc, s, role)?;
        (p, b) = (a.end, a.end_bearing());
        laid.push(a);
        if let Some((_, form)) = side.inner {
            let t = transition(p, b, v.inner, Some(s), None, form, None, None);
            (p, b) = (t.end, t.end_bearing());
            laid.push(t);
        }
    }
    // In travel order, each with its role, speed and — the arc — its cant.
    let mut outer: Vec<El> = if back { laid.iter().rev().map(reversed_element).collect() } else { laid };
    for el in &mut outer {
        el.role = role;
        el.speed = Some(base.speed);
        if el.kind == 1 {
            el.cant = Some(side.cant.copysign(signed));
        }
    }
    let travel = if back { b + 180.0 } else { b };
    if side.line {
        // The straight's line: where the curve leaves it, the way it leaves it.
        let d = dir_of(travel);
        let at = (
            p.0 + d.0 * base.length * if back { -1.0 } else { 1.0 },
            p.1 + d.1 * base.length * if back { -1.0 } else { 1.0 },
        );
        if back {
            (pick.start, pick.end) = (at, p);
        } else {
            (pick.start, pick.end) = (p, at);
        }
        pick.bearing = travel.rem_euclid(360.0);
    } else {
        // The arc beside the stretch, from where the transition leaves it (or its outer end).
        pick.radius = Some(signed);
        pick.length = side.arc_length;
        if back {
            let (start, _) = point_on_arc(p, travel, -side.arc_length, signed);
            (pick.start, pick.end, pick.bearing) = (start, p, travel.rem_euclid(360.0));
        } else {
            let (end, end_bearing) = point_on_arc(p, travel, side.arc_length, signed);
            (pick.start, pick.end, pick.bearing) = (p, end, end_bearing);
        }
    }
    if back {
        pick.run_after = 0.0;
    } else {
        pick.run_before = 0.0;
    }
    Some((pick, outer))
}

/// The picks and what is laid beyond them at `values`.
pub(crate) fn rebuilt_all(picks: &[Pick; 2], adjust: &Adjust, values: &Values) -> Option<([Pick; 2], [Vec<El>; 2])> {
    let mut out = picks.clone();
    let mut outer: [Vec<El>; 2] = Default::default();
    for k in 0..2 {
        if let Some(side) = &adjust[k] {
            let (p, o) = rebuilt(&picks[k], side, k, values[k])?;
            out[k] = p;
            outer[k] = o;
        }
    }
    Some((out, outer))
}

/// Each curve beyond a straight fitted to the old axis on its own: its
/// variables such that it and the straight it leaves — as long as the
/// straight was — lie as close to the old axis as they can (least squares of
/// their points' distances to it). Where the straights may turn, this is
/// where the joint search starts.
pub(crate) fn fit_sides(rules: &Rules, picks: &[Pick; 2], adjust: &Adjust, reference: &Reference) -> Values {
    let mut values = start_values(adjust);
    for k in 0..2 {
        let Some(side) = adjust[k].as_ref().filter(|s| s.line) else { continue };
        let one: Adjust = if k == 0 { [Some(side.clone()), None] } else { [None, Some(side.clone())] };
        let rms = |x: &[f64]| -> f64 {
            let (v, miss, _) = values_of(&one, x);
            let Some((pick, mut els)) = rebuilt(&picks[k], side, k, v[k]) else {
                return PENALTY;
            };
            let mut line = straight(pick.start, pick.end, Role::New);
            (line.speed, line.cant) = (Some(pick.speed), Some(0.0));
            if k == 0 {
                els.push(line)
            } else {
                els.insert(0, line)
            }
            let poly = chain_polyline(&els);
            let (off, _, _) = project(&poly, &reference.pts, Some(&reference.tree));
            let rule = if forbidden(rules, picks, &els) { RULE_PENALTY } else { 0.0 };
            (off.iter().map(|o| o * o).sum::<f64>() / off.len().max(1) as f64).sqrt() + MISS * miss + rule
        };
        let (x0, steps) = start_x(&one);
        if x0.is_empty() {
            continue;
        }
        let mut x = x0;
        for _ in 0..2 {
            let mut simplex = vec![x.clone()];
            for (i, st) in steps.iter().enumerate() {
                let mut y = x.clone();
                y[i] += st;
                simplex.push(y);
            }
            x = nelder_mead(
                rms,
                &x,
                &NelderMead {
                    initial_simplex: Some(simplex),
                    xatol: 1e-3,
                    fatol: 1e-8,
                    maxfev: 2 * EVALS_PER_DIM * x.len(),
                    maxiter: None,
                },
            )
            .x;
        }
        values[k] = values_of(&one, &x).0[k];
    }
    values
}

/// What became of the neighbours: per side its radius, its arc's length, its
/// far transition's length and — beyond a straight — the transition to the
/// straight's; `elements` the solution's chain (an arc beside the stretch is in it).
pub(crate) fn adjusted_info(adjust: &Adjust, picks: &[Pick; 2], outer: &[Vec<El>; 2], elements: &[El]) -> Json {
    let side = |k: usize| -> Json {
        let Some(s) = &adjust[k] else { return Json::Null };
        let o = &outer[k];
        let arc_at = o.iter().position(|el| el.kind == 1);
        let (arc, radius) = if s.line {
            let a = arc_at.map(|i| &o[i]);
            (a, a.and_then(|a| a.radius))
        } else {
            let role = if k == 0 { Role::Dep } else { Role::Arr };
            (elements.iter().find(|el| el.role == role && el.kind == 1), picks[k].radius)
        };
        // The far transition is the outermost; the one to the straight lies next to the straight.
        let (far, near) = match (k, arc_at) {
            (0, Some(i)) => (o[..i].first(), o.get(i + 1)),
            (_, Some(i)) => (o.get(i + 1), o[..i].last()),
            _ => (o.first(), None),
        };
        json!({
            "radius": radius,
            "length": arc.map(|el| el.length),
            "transition": far.map(|el| el.length),
            "inner": near.map(|el| el.length),
        })
    };
    json!([side(0), side(1)])
}

/// What a request with neighbours to adjust asks, read once.
pub(crate) struct Adjusting<'a, 'k> {
    pub(crate) rules: &'a Rules<'k>,
    pub(crate) picks: [Pick; 2],
    pub(crate) adjust: &'a Adjust,
    pub(crate) reference: &'a Reference,
    pub(crate) base: Base,
    pub(crate) tol: Tolerance,
    pub(crate) l_min: f64,
    pub(crate) clearance: Option<&'a Clearance>,
    pub(crate) floor: bool,
}

impl<'a, 'k> Adjusting<'a, 'k> {
    /// The search over the splice with the neighbours at `values`, or None where they cannot be laid.
    fn search(&self, values: &Values) -> Option<Search<'a, 'k>> {
        let (picks, outer) = rebuilt_all(&self.picks, self.adjust, values)?;
        Some(Search {
            rules: self.rules,
            picks,
            reference: self.reference,
            base: self.base.clone(),
            tol: self.tol,
            l_min: self.l_min,
            clearance: self.clearance,
            floor: self.floor,
            outer,
        })
    }

    /// The fit of one variant: the neighbours and what else is free —
    /// `inner`: the splice's radius and, fitted, its transitions' length, with
    /// their starting values and steps — to the old axis by least squares.
    /// Rounded: radii to whole metres, lengths to decimetres.
    fn fit(&self, variant: Variant, inner: &[(f64, f64)], fixed: Option<f64>) -> Option<(Search<'a, 'k>, Cand)> {
        let (mut x0, mut steps) = start_x(self.adjust);
        let outer_dims = x0.len();
        for &(v, s) in inner {
            x0.push(v);
            steps.push(s);
        }
        // The splice's radius (where it has one to choose) and its transitions' length (where fitted).
        let inner_of = |x: &[f64]| -> (Option<f64>, Variant) {
            let rest = &x[outer_dims..];
            let mut v = variant;
            let mut radius = fixed;
            let mut j = 0;
            if fixed.is_none() && inner.len() > usize::from(matches!(variant.lengths, Lengths::Fitted(_))) {
                radius = Some(rest[0]);
                j = 1;
            }
            if matches!(variant.lengths, Lengths::Fitted(_)) {
                v.lengths = Lengths::Fitted(rest[j]);
            }
            (radius, v)
        };
        let f = |x: &[f64]| -> f64 {
            let (values, miss, _) = values_of(self.adjust, x);
            let (radius, v) = inner_of(x);
            let short = |x: f64| x.is_nan() || x < 1.0;
            if radius.is_some_and(short) || matches!(v.lengths, Lengths::Fitted(l) if short(l)) {
                return PENALTY + miss * MISS;
            }
            let Some(search) = self.search(&values) else { return PENALTY + miss * MISS };
            match search.build(v, radius, Level::Coarse) {
                Some(mut c) => c.dev.rms + TOL_MISS * self.tol.excess(c.dev.left, c.dev.right) + search.rule_penalty(&mut c) + miss * MISS,
                None => PENALTY + miss * MISS,
            }
        };
        let n = x0.len();
        let mut simplex = vec![x0.clone()];
        for (i, s) in steps.iter().enumerate() {
            let mut p = x0.clone();
            p[i] += s;
            simplex.push(p);
        }
        let m = nelder_mead(
            f,
            &x0,
            &NelderMead {
                initial_simplex: Some(simplex),
                xatol: 0.05,
                fatol: 1e-6,
                maxfev: EVALS_PER_DIM * n,
                maxiter: None,
            },
        );
        // Rounded: the neighbours' radii to whole metres within their ranges, the lengths to decimetres.
        let mut x = m.x;
        rounded(self.adjust, &mut x);
        let (radius, v) = inner_of(&x);
        let radius = radius.map(|r| if fixed.is_some() { r } else { r.round().max(1.0) });
        let v = match v.lengths {
            Lengths::Fitted(l) => Variant {
                lengths: Lengths::Fitted(((l * 10.0).round() / 10.0).max(1.0)),
                ..v
            },
            _ => v,
        };
        let (values, _, _) = values_of(self.adjust, &x);
        let search = self.search(&values)?;
        let cand = search.build(v, radius, Level::Fine)?;
        Some((search, cand))
    }

    /// The answer at one speed: per variant the better of the neighbours as
    /// they are and adjusted, best first.
    pub(crate) fn answer(&self, speed: f64, fixed: Option<f64>, tolerance: f64) -> Json {
        let Some(as_they_are) = self.search(&start_values(self.adjust)) else {
            return json!({"error": "reconnect_error_no_fit", "params": {}});
        };
        let two_arcs = as_they_are.picks.iter().all(|p| p.radius.is_some());
        // Between two arcs the splice inserts no arc of its own.
        let fixed = if two_arcs { None } else { fixed };
        let mut variants: Vec<Variant> = [Lengths::Regular, Lengths::Minimum, Lengths::None]
            .into_iter()
            .map(|lengths| Variant {
                lengths,
                arc_join: ArcJoin::Straight,
            })
            .collect();
        if two_arcs {
            variants.push(Variant {
                lengths: Lengths::None,
                arc_join: ArcJoin::Transition,
            });
        }
        let mut best: Vec<Solution> = Vec::new();
        // The regular variant's best, adjusted or not: the fitted one starts from it.
        let mut regular: Option<(Vec<(f64, f64)>, f64)> = None;
        for v in variants {
            let start = if two_arcs {
                as_they_are.build(v, None, Level::Fine)
            } else {
                as_they_are.best_radius(v, fixed)
            };
            let inner: Vec<(f64, f64)> = match start.as_ref().and_then(|c| c.radius) {
                Some(r) if fixed.is_none() => vec![(r.abs(), (r.abs() * 0.02).max(1.0))],
                _ => Vec::new(),
            };
            // Without a start of its own the variant's radius is searched with the neighbours as they are only.
            let fitted = if start.is_some() || two_arcs || fixed.is_some() {
                self.fit(v, &inner, fixed)
            } else {
                None
            };
            let chosen = self.better(start.and_then(|c| Some((self.search(&start_values(self.adjust))?, c))), fitted);
            if let Some((search, cand)) = chosen {
                if v.lengths == Lengths::Regular && v.arc_join == ArcJoin::Straight {
                    let length = cand
                        .sol
                        .lengths
                        .as_ref()
                        .map(|sides| sides.iter().map(|s| s.length).fold(0.0, f64::max))
                        .filter(|l| *l > 0.0);
                    if let Some(l) = length {
                        let r: Vec<(f64, f64)> = cand
                            .radius
                            .filter(|_| fixed.is_none())
                            .map(|r| vec![(r.abs(), (r.abs() * 0.02).max(1.0))])
                            .unwrap_or_default();
                        regular = Some((r, l));
                    }
                }
                best.push(self.finished(&search, cand));
            }
        }
        // The transitions as long as fits best, from the regular variant on (Entscheidung 202).
        if let Some((mut inner, l)) = regular.filter(|_| speed > 0.0) {
            inner.push((l, (l * 0.4).max(2.0)));
            let v = Variant {
                lengths: Lengths::Fitted(l),
                arc_join: ArcJoin::Straight,
            };
            if let Some((search, cand)) = self.fit(v, &inner, fixed) {
                best.push(self.finished(&search, cand));
            }
        }
        if best.is_empty() {
            return json!({"error": "reconnect_error_no_fit", "params": {}});
        }
        best.sort_by(|a, b| {
            rank_answer(self.rules, a)
                .partial_cmp(&rank_answer(self.rules, b))
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        json!({"solutions": best.iter().map(Solution::to_json).collect::<Vec<_>>(), "tolerance": tolerance})
    }

    /// The better of two candidates, each judged by its own search.
    fn better(&self, a: Option<(Search<'a, 'k>, Cand)>, b: Option<(Search<'a, 'k>, Cand)>) -> Option<(Search<'a, 'k>, Cand)> {
        match (a, b) {
            (None, b) => b,
            (a, None) => a,
            (Some((sa, ca)), Some((sb, cb))) => {
                let (mut oa, mut ob) = (Some(ca), Some(cb));
                let (ka, kb) = (sa.key(&mut oa), sb.key(&mut ob));
                if kb < ka { Some((sb, ob.unwrap())) } else { Some((sa, oa.unwrap())) }
            }
        }
    }

    /// A candidate as the answer has it, with what became of the neighbours.
    fn finished(&self, search: &Search, cand: Cand) -> Solution {
        let mut sol = search.finish(cand);
        let adjusted = adjusted_info(self.adjust, &search.picks, &search.outer, &sol.elements);
        if let Some(r) = sol.extra.get_mut("reconnect").and_then(Json::as_object_mut) {
            r.insert("adjusted".into(), adjusted);
        }
        sol
    }
}
