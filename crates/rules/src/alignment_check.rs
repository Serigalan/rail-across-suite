// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The rule catalogue applied to an element chain — the app's
//! packages/core/src/rules/alignmentCheck.js, ported. The shared vectors
//! (packages/core/constraints/tests/checks.json) hold the two alike.
//!
//! [`crate::grenzen`] derives the bounds a run builds to; this judges what a
//! run built, the way the app's element table does — every rule, full scopes,
//! severities — without asking the bounds anything. A run that obeys its own
//! bounds but lands on a finding the table would show is exactly what it is
//! here to catch.
//!
//! Like the app it fills the scope from the elements and nothing else: a
//! transition's cant at its ends is its neighbours' (transitionCantEnds), the
//! deficiency is rounded to the millimetre (computeCantDefSigned).

use crate::catalogue::{Catalogue, Rule};
use crate::element::Element;
use crate::expr::{Error, Value};

pub const CANT_DEF_COEFF: f64 = 11.8;
const CURVATURE_EPS: f64 = 1e-6;

fn curv(r: Option<f64>) -> f64 {
    match r {
        Some(r) if r != 0.0 => 1.0 / r,
        _ => 0.0,
    }
}

fn k_start(el: &Element) -> f64 {
    curv(if el.is_transition() { el.r1 } else { el.radius })
}

fn k_end(el: &Element) -> f64 {
    curv(if el.is_transition() { el.r2 } else { el.radius })
}

/// The cant an element states at one end itself, else its one cant.
fn own_end(el: Option<&Element>, end: Option<f64>) -> f64 {
    match el {
        None => 0.0,
        Some(el) => end.or(el.cant).unwrap_or(0.0),
    }
}

/// The one cant of an element. A record states it as `cant` where it is the
/// same at both ends and as `cantStart` + `cantEnd` where it ramps (decision
/// 369); then it is the end that helps the curve least, as
/// geometry.withCantRamp derives it.
fn cant(el: &Element) -> f64 {
    if el.cant.is_some() || el.is_transition() {
        return el.cant.unwrap_or(0.0);
    }
    let (Some(start), Some(end)) = (el.cant_start, el.cant_end) else {
        return 0.0;
    };
    match el.radius {
        Some(r) if r != 0.0 && r.signum() * end < r.signum() * start => end,
        _ => start,
    }
}

pub(crate) fn cant_ends(els: &[Element], i: usize) -> (f64, f64) {
    // Every element may state the cant at its ends (decision 355): an arc or a
    // straight where it changes along it, a transition where its neighbours do
    // not imply it.
    let el = &els[i];
    if !el.is_transition() {
        return (own_end(Some(el), el.cant_start), own_end(Some(el), el.cant_end));
    }
    let prev = i.checked_sub(1).map(|j| &els[j]);
    let next = els.get(i + 1);
    (
        el.cant_start.unwrap_or_else(|| own_end(prev, prev.and_then(|p| p.cant_end))),
        el.cant_end.unwrap_or_else(|| own_end(next, next.and_then(|n| n.cant_start))),
    )
}

/// Two cants this close are one [mm] (`SAME_CANT`).
const SAME_CANT: f64 = 0.001;

/// What meets at the joint between elements `i` and `i + 1` where two straight
/// ramps (clothoids carrying cant) meet in the inflection of a reverse curve —
/// None anywhere else (LP.UB.10).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RampsMeet {
    /// Stated as a Gleisschere: the first ramp ends with Δh, the second begins with −Δh.
    pub scissor: bool,
    /// Δh, the lift of both rails at the inflection [mm]; 0 without a Gleisschere.
    pub lift: f64,
    /// How far Δh is from what two rails running straight through both ramps give [mm]; 0 without one.
    pub misfit: f64,
}

/// Do two straight ramps meet at the joint between `i` and `i + 1` (LP.UB.10)?
/// Both clothoids, both without curvature at the joint, the curvature turning
/// the other way across it, and each carrying cant. A Gleisschere is stated
/// with the lift of both rails at the joint as the cant there, signed as the
/// ramp's own (90 → 45 | −45 → −90): each rail then runs straight through
/// both ramps where Δh = u₁·l₂/(l₁ + l₂) = u₂·l₁/(l₁ + l₂).
pub fn ramps_meet(els: &[Element], i: usize) -> Option<RampsMeet> {
    let (a, b) = (els.get(i)?, els.get(i + 1)?);
    if a.form() != Some("clothoid") || b.form() != Some("clothoid") {
        return None;
    }
    let (k1, k2) = (k_start(a), k_end(b));
    if k_end(a).abs() > CURVATURE_EPS
        || k_start(b).abs() > CURVATURE_EPS
        || k1.abs() <= CURVATURE_EPS
        || k2.abs() <= CURVATURE_EPS
        || k1.signum() == k2.signum()
    {
        return None;
    }
    let ((u1, h1), (h2, u2)) = (cant_ends(els, i), cant_ends(els, i + 1));
    if u1.abs() <= SAME_CANT || u2.abs() <= SAME_CANT {
        return None;
    }
    let scissor = h1.abs() > SAME_CANT
        && (h1 + h2).abs() <= SAME_CANT
        && h1.signum() == u1.signum()
        && h2.signum() == u2.signum()
        && h1.abs() < u1.abs()
        && h2.abs() < u2.abs();
    if !scissor {
        return Some(RampsMeet {
            scissor: false,
            lift: 0.0,
            misfit: 0.0,
        });
    }
    let (l1, l2) = (a.length.unwrap_or(0.0), b.length.unwrap_or(0.0));
    let lift = h1.abs();
    let misfit = if l1 + l2 > 0.0 {
        (lift - u1.abs() * l2 / (l1 + l2)).abs().max((lift - u2.abs() * l1 / (l1 + l2)).abs())
    } else {
        f64::INFINITY
    };
    Some(RampsMeet { scissor: true, lift, misfit })
}

/// The cant at the two ends of element `i` as the cross level has it: as
/// stated ([`cant_ends`]), but 0 at a Gleisschere's joint, where the cant
/// stated is the lift of both rails.
pub fn true_cant_ends(els: &[Element], i: usize) -> (f64, f64) {
    let (start, end) = cant_ends(els, i);
    let at = |j: Option<usize>| j.and_then(|j| ramps_meet(els, j)).is_some_and(|m| m.scissor);
    (if at(i.checked_sub(1)) { 0.0 } else { start }, if at(Some(i)) { 0.0 } else { end })
}

/// The cant deficiency [mm], rounded to the millimetre half up as Math.round.
fn deficiency(v: f64, radius: Option<f64>, cant: f64) -> f64 {
    match radius {
        Some(r) if r != 0.0 => (CANT_DEF_COEFF * v * v / r.abs() - cant * r.signum() + 0.5).floor(),
        _ => 0.0,
    }
}

/// Does `b` run on as `a` does — no transition, the same curvature?
fn same_geometry(a: Option<&Element>, b: &Element) -> bool {
    a.is_some_and(|a| !a.is_transition() && !b.is_transition() && (curv(a.radius) - curv(b.radius)).abs() < CURVATURE_EPS)
}

/// The runs of one curvature beside a chain that is only part of its track
/// (alignmentCheck.runBeside), for LP.EL.01.
#[derive(Debug, Clone, Copy, Default)]
pub struct Context<'a> {
    pub before: Option<&'a Element>,
    pub after: Option<&'a Element>,
}

/// The element's length as LP.EL.01 reads it: with its neighbours of the
/// same curvature, which are one straight or one arc on the ground
/// (Entscheidungen 356, 363). A run reaching the chain's end goes on into
/// `context`.
fn run_length(els: &[Element], i: usize, context: Context) -> f64 {
    let el = &els[i];
    let mut length = el.length.unwrap_or(0.0);
    if el.is_transition() {
        return length;
    }
    let mut j = i;
    while j > 0 && same_geometry(Some(&els[j - 1]), el) {
        length += els[j - 1].length.unwrap_or(0.0);
        j -= 1;
    }
    if j == 0 && same_geometry(context.before, el) {
        length += context.before.and_then(|b| b.length).unwrap_or(0.0);
    }
    let mut j = i + 1;
    while j < els.len() && same_geometry(Some(&els[j]), el) {
        length += els[j].length.unwrap_or(0.0);
        j += 1;
    }
    if j >= els.len() && same_geometry(context.after, el) {
        length += context.after.and_then(|a| a.length).unwrap_or(0.0);
    }
    length
}

/// The scope of the element rules for element `i`, as the app's elementScope fills it.
pub fn element_scope(els: &[Element], i: usize, context: Context) -> Vec<(&'static str, Value)> {
    let el = &els[i];
    let prev = i.checked_sub(1).map(|j| &els[j]);
    let next = els.get(i + 1);
    let v = el.speed.unwrap_or(0.0);
    // The cant changes from end to end as the cross level does; the rails
    // rise as stated — in a Gleisschere each by Δh less than the cant changes.
    let (start, end) = true_cant_ends(els, i);
    let du = (end - start).abs();
    let rise = {
        let (s, e) = cant_ends(els, i);
        (e - s).abs()
    };
    // Signed with the curve like the cant: across a reverse transition the
    // deficiency changes sides, and the ramp carries the sum.
    let side = |r: Option<f64>, c: f64| match r {
        Some(r) if r != 0.0 => r.signum() * deficiency(v, Some(r), c),
        _ => 0.0,
    };
    let duf = if el.is_transition() {
        (side(el.r2, end) - side(el.r1, start)).abs()
    } else {
        0.0
    };
    let length = el.length.unwrap_or(0.0);
    let reverse = el.element_type.as_deref() == Some("straight")
        && match (prev, next) {
            (Some(p), Some(n)) => {
                let (a, b) = (k_end(p), k_start(n));
                a.abs() > CURVATURE_EPS && b.abs() > CURVATURE_EPS && a.signum() != b.signum()
            }
            _ => false,
        };
    vec![
        ("element.design_speed", v.into()),
        ("element.length", run_length(els, i, context).into()),
        ("element.cant", cant(el).abs().into()),
        ("element.radius", el.radius.unwrap_or(0.0).abs().into()),
        ("element.transition_form", el.form().unwrap_or("").into()),
        ("prev.design_speed", prev.and_then(|p| p.speed).unwrap_or(v).into()),
        ("next.design_speed", next.and_then(|n| n.speed).unwrap_or(v).into()),
        ("physics.u_f", deficiency(v, el.radius, cant(el)).into()),
        ("physics.delta_u", du.into()),
        ("physics.delta_u_f", duf.into()),
        ("physics.ramp_slope", if rise > 0.0 { 1000.0 * length / rise } else { f64::INFINITY }.into()),
        ("model.reverse_curve_straight", reverse.into()),
    ]
}

/// The scope of the boundary rules between elements `i` and `i + 1`.
pub fn boundary_scope(els: &[Element], i: usize) -> Vec<(&'static str, Value)> {
    let (a, b) = (&els[i], &els[i + 1]);
    let step = (k_end(a) - k_start(b)).abs();
    let jump = step > CURVATURE_EPS;
    let meet = ramps_meet(els, i);
    vec![
        ("prev.cant_end", true_cant_ends(els, i).1.into()),
        ("next.cant_start", true_cant_ends(els, i + 1).0.into()),
        ("model.straight_ramps_meet", meet.is_some().into()),
        ("model.cant_scissor", meet.is_some_and(|m| m.scissor).into()),
        ("physics.scissor_misfit", meet.map_or(0.0, |m| m.misfit).into()),
        ("prev.design_speed", a.speed.unwrap_or(0.0).into()),
        ("next.design_speed", b.speed.unwrap_or(0.0).into()),
        ("physics.curvature_jump", jump.into()),
        ("physics.r_w", if jump { 1.0 / step } else { f64::INFINITY }.into()),
    ]
}

/// One finding: where ("#i", or "#i|#j" for a boundary), the rule, the severity.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Finding {
    pub at: String,
    pub rule: String,
    pub severity: String,
}

fn apply(
    catalogue: &Catalogue,
    rules: &[&Rule],
    base: &[(&str, Value)],
    in_context: Option<&dyn Fn(&str) -> bool>,
    excluded: &[&str],
    at: &str,
    out: &mut Vec<Finding>,
) -> Result<(), Error> {
    let scope = catalogue.scope(base);
    for rule in rules {
        if rule.excludes.iter().any(|e| excluded.contains(&e.as_str())) {
            continue;
        }
        let outcome = catalogue.evaluate_rule(rule, &scope, in_context)?;
        if outcome.applied {
            out.push(Finding {
                at: at.to_string(),
                rule: rule.id.clone(),
                severity: outcome.severity.unwrap_or_default(),
            });
        }
    }
    Ok(())
}

/// Every rule applied to the chain. `only`: the elements to judge
/// (boundaries count where either side is one of them), all of them when
/// None. `context`: the runs of one curvature beside a chain that is only
/// part of its track, for LP.EL.01.
pub fn check_track(catalogue: &Catalogue, els: &[Element], only: Option<&[usize]>, context: Context) -> Result<Vec<Finding>, Error> {
    let judged = |i: usize| only.is_none_or(|o| o.contains(&i));
    let speed = |el: &Element| el.speed.is_some_and(|v| v != 0.0);
    let ramp_rules = catalogue.rules_for_scope("cant_ramp");
    let boundary_rules = catalogue.rules_for_scope("boundary");
    let mut findings = Vec::new();
    for (i, el) in els.iter().enumerate() {
        if !judged(i) || !speed(el) {
            continue;
        }
        let in_switch = el.in_switch();
        let ctx = move |id: &str| id == "switch_area" && in_switch;
        let base = element_scope(els, i, context);
        let at = format!("#{i}");
        apply(
            catalogue,
            &catalogue.rules_for_element(el.type_id(), el.form()),
            &base,
            Some(&ctx),
            &[],
            &at,
            &mut findings,
        )?;
        let du = base.iter().find(|(n, _)| *n == "physics.delta_u").and_then(|(_, v)| v.as_num()).unwrap_or(0.0);
        if du > 0.0 {
            // A ramp on an arc or a straight is LP.UB.02's Sonderfall (decision 355).
            // On a transition the ramp has the transition's form — the straight
            // ramp on a clothoid, the curved one on a Bloss transition —, so it
            // always matches.
            let ramp = [
                ("model.ramp_on_transition", el.is_transition().into()),
                ("model.ramp_form_matches", el.is_transition().into()),
            ];
            apply(catalogue, &ramp_rules, &ramp, None, &[], &at, &mut findings)?;
        }
    }
    for i in 0..els.len().saturating_sub(1) {
        let (a, b) = (&els[i], &els[i + 1]);
        if !(judged(i) || judged(i + 1)) || !speed(a) || !speed(b) {
            continue;
        }
        let internal = a.in_switch() && b.in_switch() && a.switch_id == b.switch_id;
        let either = a.in_switch() || b.in_switch();
        let ctx = move |id: &str| id == "switch_area" && either;
        let excluded: &[&str] = if internal { &["switch_internal"] } else { &[] };
        apply(
            catalogue,
            &boundary_rules,
            &boundary_scope(els, i),
            Some(&ctx),
            excluded,
            &format!("#{i}|#{}", i + 1),
            &mut findings,
        )?;
    }
    Ok(findings)
}
