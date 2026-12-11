// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Reconnecting between two straights with one arc or several — a compound
//! curve (Korbbogen), every arc turning the way the corner turns, or reverse
//! curves (Gegenbögen), each arc turning the way its radius's sign says
//! ("Bestehende Elemente neu verbinden", decision 0024).
//!
//! Between two arcs that turn opposite ways the joint is a transition out of
//! the first to the straight, the straight between them (Zwischengerade) — at
//! the length asked for, 0 too where two Bloss transitions meet, or free —
//! and a transition into the second, both of the joint's mode and form. Such
//! a curve is laid by [`fit_mixed_group`]: where it begins on the departure's
//! line and the sweeps of the arcs between the first and the last are
//! searched, the first and the last arc's sweeps close it onto the arrival's
//! line — between two parallel straights too (a Verschwenkung).
//!
//! The two straights stay on their lines; between them the curve is laid by
//! [`fit_compound_group`]: per arc a radius within the range asked for and the
//! cant asked for (or the one the app proposes for the radius), per joint —
//! before the first arc, between two, after the last — a transition at its
//! Regellänge, its Mindestlänge or none, the lengths the rules give between
//! its neighbours. What is free — each radius within its range, and how the
//! corner's turn is shared among the arcs — is searched so that the new axis
//! lies as close to the old one as it can: by least squares first, then by
//! the largest deviation, the radii rounded to whole metres at the end. An arc
//! may be held to a stretch of the old axis (stations from its start); its
//! ends are then kept inside it.
//!
//! Each transition's length is free as well (decision 0024): the Regel- or
//! Mindestlänge is only the shortest it may be, the search lengthens it where
//! the old axis is followed better so, the length rounded to centimetres at
//! the end. Each arc may name its own speed and cant deficiency besides its
//! cant: it is then held to permit that speed with that deficiency (the
//! Regelwert where none is named), and its transitions are the ones the
//! faster of their two neighbours asks for. Each transition may take its
//! own form, clothoid or Bloss.
//!
//! The answer is one solution in the form of [`crate::reconnect`]'s, with
//! `reconnect.arcs` (radius, cant, length, stations, kept in its stretch) and
//! `reconnect.transitions` (mode and length) beside the deviation.

use crate::clearance::{CantModel, auto_cant, check, described};
use crate::element::Element;
use crate::geometry::{GroupFit, Joint, Profile, Pt, Segment, dir_of, fit_compound_group, fit_mixed_group, permissible_speed, radius_for_speed};
use crate::limits::transition_lengths;
use crate::numerics::{NelderMead, nelder_mead};
use crate::reconnect::{Clearance, Level, RULE_PENALTY, Reference, TOL_MISS, Tolerance, band, chain_polyline, forbidden, measure, round_to};
use crate::reconnect_adjust::{
    Adjust, EVALS_PER_DIM as ADJUST_EVALS, MISS as ADJUST_MISS, adjusted_info, fit_sides, held_radii, rebuilt_all, rounded, start_values, values_of, x_of,
};
use crate::rules::Rules;
use crate::splice::{El, End, Info, Pick, Role, Solution, arc, continuous, cost, judge, straight, transition};
use serde_json::{Map, Value as Json, json};

pub mod variants;

/// What a candidate that cannot be built counts as, and what each metre a
/// condition is missed by adds to it.
const PENALTY: f64 = 1e3;
const MISS: f64 = 10.0;
/// Each search's evaluations at most, per free variable.
const EVALS_PER_DIM: usize = 300;
/// How far an arc's end may lie outside the stretch it is held to [m].
const RANGE_TOL: f64 = 0.05;
/// The most arcs one curve is laid with.
pub const MAX_ARCS: usize = 8;
/// What one unit of a transition's stretch adds to it, at least [m] — else its shortest length.
const STRETCH_UNIT: f64 = 10.0;
/// What one unit of the search's variable moves the start of a reverse curve along the departure's line [m].
const ENTRY_UNIT: f64 = 10.0;
/// The sweep an arc between the first and the last of a reverse curve starts from, without an old one [rad].
const MID_SWEEP: f64 = 0.05;

fn bad(what: &str) -> String {
    format!("invalid request: {what}")
}

/// How a joint's transition is asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ramp {
    Regular,
    Minimum,
    None,
}

impl Ramp {
    fn parse(v: Option<&str>) -> Result<Ramp, String> {
        match v {
            Some("regular") => Ok(Ramp::Regular),
            Some("minimum") => Ok(Ramp::Minimum),
            Some("none") => Ok(Ramp::None),
            _ => Err(bad("transitions")),
        }
    }

    fn id(self) -> &'static str {
        match self {
            Ramp::Regular => "regular",
            Ramp::Minimum => "minimum",
            Ramp::None => "none",
        }
    }
}

/// One arc as asked for: its radius range [m], its cant [mm] or None for the
/// one proposed, its own speed [km/h] and cant deficiency [mm] or None for
/// the request's speed and the Regelwert, the stretch of the old axis it is
/// held to, and where the search may start (the old arc's radius and length).
#[derive(Debug, Clone)]
pub struct ArcAsk {
    /// Which way it turns: +1 right, −1 left (the sign of its radii).
    pub sign: f64,
    pub r_min: f64,
    pub r_max: f64,
    pub cant: Option<f64>,
    pub speed: Option<f64>,
    pub uf: Option<f64>,
    pub from: Option<f64>,
    pub to: Option<f64>,
    pub r0: Option<f64>,
    pub l0: Option<f64>,
}

/// The arcs and the n + 1 transitions of a request — each transition's
/// shortest and its form (None: the request's) —, with the old transitions'
/// lengths where the request names them (to start from).
#[derive(Debug, Clone)]
pub struct Ask {
    pub arcs: Vec<ArcAsk>,
    pub ramps: Vec<Ramp>,
    pub forms: Vec<Option<Profile>>,
    pub t0: Option<Vec<f64>>,
    /// Per joint the straight between two arcs that turn opposite ways: its
    /// length [m], None free (≥ 0); ignored at any other joint.
    pub gaps: Vec<Option<f64>>,
    /// The old straights' lengths there (to start from).
    pub g0: Option<Vec<f64>>,
    /// The pieces whose lengths are laid, joint by joint ([`Slot`]).
    pub slots: Vec<Slot>,
}

/// What a piece of a joint is: the joint's one transition, or — between two
/// arcs that turn opposite ways — the transition out of the first arc, the
/// straight, the transition into the second.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Whole,
    Out,
    Gap,
    In,
}

/// A piece of joint `joint` whose length is laid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Slot {
    pub joint: usize,
    pub part: Part,
}

impl Ask {
    /// `arcs`: [{rMin, rMax, cant?, speed?, uf?, from?, to?, r0?, l0?}],
    /// `transitions`: n + 1 of "regular" | "minimum" | "none" — the shortest
    /// each may be —, `transitionForms`: n + 1 of "clothoid" | "bloss" | null
    /// (the request's `transition`; all of it where absent), `t0`: n + 1 old
    /// lengths or null (ignored unless n + 1).
    pub fn from_json(payload: &Json) -> Result<Option<Ask>, String> {
        let Some(raw) = payload.get("arcs").filter(|a| !a.is_null()) else {
            return Ok(None);
        };
        let list = raw.as_array().filter(|a| !a.is_empty() && a.len() <= MAX_ARCS).ok_or_else(|| bad("arcs"))?;
        let opt = |a: &Json, k: &str| a.get(k).and_then(Json::as_f64).filter(|v| v.is_finite());
        let arcs = list
            .iter()
            .map(|a| {
                // The radii with their sign: + right, − left; both the same way.
                let (lo, hi) = (opt(a, "rMin").ok_or_else(|| bad("rMin"))?, opt(a, "rMax").ok_or_else(|| bad("rMax"))?);
                if lo == 0.0 || hi == 0.0 || lo.signum() != hi.signum() {
                    return Err(bad("rMin/rMax"));
                }
                let (r_min, r_max) = (lo.abs().min(hi.abs()), lo.abs().max(hi.abs()));
                let (from, to) = (opt(a, "from"), opt(a, "to"));
                if let (Some(f), Some(t)) = (from, to)
                    && t <= f
                {
                    return Err(bad("from/to"));
                }
                let speed = opt(a, "speed");
                if speed.is_some_and(|v| v <= 0.0) {
                    return Err(bad("speed"));
                }
                let uf = opt(a, "uf");
                if uf.is_some_and(|v| v < 0.0) {
                    return Err(bad("uf"));
                }
                Ok(ArcAsk {
                    sign: lo.signum(),
                    r_min,
                    r_max,
                    cant: opt(a, "cant").map(f64::abs),
                    speed,
                    uf,
                    from,
                    to,
                    r0: opt(a, "r0").map(f64::abs).filter(|r| *r > 0.0),
                    l0: opt(a, "l0").filter(|l| *l > 0.0),
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let ramps = payload
            .get("transitions")
            .and_then(Json::as_array)
            .filter(|t| t.len() == arcs.len() + 1)
            .ok_or_else(|| bad("transitions"))?
            .iter()
            .map(|t| Ramp::parse(t.as_str()))
            .collect::<Result<Vec<_>, String>>()?;
        let t0 = payload
            .get("t0")
            .and_then(Json::as_array)
            .filter(|t| t.len() == arcs.len() + 1)
            .map(|t| t.iter().map(|l| l.as_f64().filter(|l| l.is_finite() && *l > 0.0).unwrap_or(0.0)).collect());
        let forms = match payload.get("transitionForms").filter(|f| !f.is_null()) {
            None => vec![None; arcs.len() + 1],
            Some(f) => f
                .as_array()
                .filter(|f| f.len() == arcs.len() + 1)
                .ok_or_else(|| bad("transitionForms"))?
                .iter()
                .map(|f| match f.as_str() {
                    _ if f.is_null() => Ok(None),
                    Some("clothoid") => Ok(Some(Profile::Clothoid)),
                    Some("bloss") => Ok(Some(Profile::Bloss)),
                    _ => Err(bad("transitionForms")),
                })
                .collect::<Result<Vec<_>, String>>()?,
        };
        let per_joint = |k: &str| -> Result<Option<Vec<Option<f64>>>, String> {
            match payload.get(k).filter(|g| !g.is_null()) {
                None => Ok(None),
                Some(g) => {
                    let list = g.as_array().filter(|g| g.len() == arcs.len() + 1).ok_or_else(|| bad(k))?;
                    list.iter()
                        .map(|v| match v.as_f64() {
                            _ if v.is_null() => Ok(None),
                            Some(x) if x.is_finite() && x >= 0.0 => Ok(Some(x)),
                            _ => Err(bad(k)),
                        })
                        .collect::<Result<Vec<_>, String>>()
                        .map(Some)
                }
            }
        };
        let gaps = per_joint("gaps")?.unwrap_or_else(|| vec![None; arcs.len() + 1]);
        let g0 = per_joint("g0")?.map(|g| g.into_iter().map(|x| x.unwrap_or(0.0)).collect());
        let mut ask = Ask {
            arcs,
            ramps,
            forms,
            t0,
            gaps,
            g0,
            slots: Vec::new(),
        };
        ask.slots = ask.slots_of();
        Ok(Some(ask))
    }

    /// Do the arcs not all turn the same way (reverse curves)?
    pub fn mixed(&self) -> bool {
        self.arcs.iter().any(|a| a.sign != self.arcs[0].sign)
    }

    /// Is joint `j` between two arcs that turn opposite ways?
    pub fn reverse(&self, j: usize) -> bool {
        j > 0 && j < self.arcs.len() && self.arcs[j - 1].sign != self.arcs[j].sign
    }

    fn slots_of(&self) -> Vec<Slot> {
        (0..=self.arcs.len())
            .flat_map(|joint| {
                let parts: &[Part] = if self.reverse(joint) {
                    &[Part::Out, Part::Gap, Part::In]
                } else {
                    &[Part::Whole]
                };
                parts.iter().map(move |&part| Slot { joint, part })
            })
            .collect()
    }
}

/// The two straights' lines: a point on each and its direction of travel.
struct Lines {
    p1: Pt,
    d1: Pt,
    b1: f64,
    p2: Pt,
    d2: Pt,
    b2: f64,
    /// +1 where the corner turns right, −1 left.
    side: f64,
    turn: f64,
}

/// How long the transitions are: each its shortest plus its stretch (≥ 0)
/// times [`STRETCH_UNIT`] or its shortest, whichever more — or each at a length.
#[derive(Debug, Clone)]
enum Ramps {
    Stretch(Vec<f64>),
    Fixed(Vec<f64>),
}

/// What a search holds: nothing, the stretches of the pieces laid (their
/// roots), or the radii and the pieces' lengths.
#[derive(Clone, Copy)]
enum Held<'x> {
    Nothing,
    Stretches(&'x [f64]),
    Shape(&'x [f64], &'x [f64]),
}

/// One curve laid: the chain and what the answer says of it.
struct Laid {
    elements: Vec<El>,
    radii: Vec<f64>,
    /// Which way each arc turns: +1 right, −1 left.
    signs: Vec<f64>,
    cants: Vec<f64>,
    /// Each piece's length (`Ask::slots`): transitions, and straights between reverse arcs.
    ramps: Vec<f64>,
    /// Each piece's shortest length at these radii.
    shortest: Vec<f64>,
    /// Each piece's longest (LP.UB.08, the flattest ramp; infinite where nothing bounds it).
    longest: Vec<f64>,
    arc_lengths: Vec<f64>,
    /// Each arc's first and last point.
    arc_ends: Vec<(Pt, Pt)>,
    entry: f64,
    exit: f64,
}

/// A candidate: laid, measured, and what it misses.
struct Cand {
    laid: Laid,
    poly: Vec<Pt>,
    /// The largest deviation to the left and to the right, in travel.
    left: f64,
    right: f64,
    rms: f64,
    /// Metres by which the straights or the stretches the arcs are held to are missed, and arcs too short.
    miss: f64,
    /// The rule catalogue does not allow it (from "Zustimmung erforderlich" on).
    forbidden: bool,
}

pub(crate) struct Search<'a, 'k> {
    pub rules: &'a Rules<'k>,
    pub picks: [Pick; 2],
    pub reference: &'a Reference,
    pub speed: f64,
    pub profile: Profile,
    pub model: CantModel,
    pub tol: Tolerance,
    pub l_min: f64,
    pub clearance: Option<&'a Clearance>,
    pub ask: Ask,
    /// Optimized for speed (decision 0024): every arc must permit `speed` at the Regelwert.
    pub floor: bool,
    /// The curves beyond the straights adjusted with the stretch, so that the straights may turn (reconnect_adjust.rs).
    pub adjust: Option<&'a Adjust>,
    /// What lies beyond the departure's straight and beyond the arrival's, laid anew — part of every chain.
    pub outer: [Vec<El>; 2],
}

impl<'a, 'k> Search<'a, 'k> {
    fn lines(&self) -> Option<Lines> {
        let (dep, arr) = (&self.picks[0], &self.picks[1]);
        let (d1, d2) = (dir_of(dep.bearing), dir_of(arr.bearing));
        let turn = (d1.0 * d2.1 - d1.1 * d2.0).atan2(d1.0 * d2.0 + d1.1 * d2.1);
        // Reverse curves may join two parallel straights; a compound curve may not.
        if turn.abs() < 1e-9 && !self.ask.mixed() {
            return None;
        }
        Some(Lines {
            p1: dep.start,
            d1,
            b1: dep.bearing,
            p2: arr.end,
            d2,
            b2: arr.bearing,
            side: if turn > 0.0 { -1.0 } else { 1.0 },
            turn,
        })
    }

    /// The form of joint `j`'s transition: its own, else the request's.
    fn form(&self, j: usize) -> Profile {
        self.ask.forms[j].unwrap_or(self.profile)
    }

    /// Is joint `j` laid as a Gleisschere (LP.UB.10)? Between two arcs that
    /// turn opposite ways, the straight between held at 0, two clothoids: two
    /// straight ramps meet, so the cant is built over both — each rail
    /// straight through them, the second as long as the first's gradient
    /// makes it (l₂ = l₁·u₂/u₁).
    fn scissor(&self, j: usize) -> bool {
        self.ask.reverse(j) && self.ask.gaps[j] == Some(0.0) && self.ask.ramps[j] != Ramp::None && self.form(j) == Profile::Clothoid
    }

    /// The speed arc `i` runs at: its own, else the request's.
    fn v(&self, i: usize) -> f64 {
        self.ask.arcs[i].speed.unwrap_or(self.speed)
    }

    /// The speed of joint `j`'s transition: the faster of its neighbours'.
    fn joint_v(&self, j: usize) -> f64 {
        let n = self.ask.arcs.len();
        match j {
            0 => self.v(0),
            j if j == n => self.v(n - 1),
            j => self.v(j - 1).max(self.v(j)),
        }
    }

    /// Must arc `i` permit its speed? Where it names its own speed or cant
    /// deficiency, and every arc when optimized for speed.
    fn bound(&self, i: usize) -> bool {
        let a = &self.ask.arcs[i];
        self.floor || a.speed.is_some() || a.uf.is_some()
    }

    /// The speed arc `i` permits at radius `r` and cant `u`: with the
    /// deficiency it names, else the Regelwert.
    fn permitted(&self, i: usize, r: f64, u: f64) -> f64 {
        match self.ask.arcs[i].uf {
            Some(uf) => permissible_speed(r, u, uf),
            None => self.rules.reg.speed(r, u, false),
        }
    }

    /// The radius at which arc `i` with cant `u` reaches its speed.
    fn radius_needed(&self, i: usize, u: f64) -> f64 {
        match self.ask.arcs[i].uf {
            Some(uf) => radius_for_speed(self.v(i), u, uf),
            None => self.rules.reg.radius_for(self.v(i), u, false),
        }
    }

    fn arc_element(&self, signed_r: f64, cant: f64, speed: f64) -> Element {
        Element {
            element_type: Some("arc".into()),
            radius: Some(signed_r),
            cant: Some(cant.copysign(signed_r)),
            speed: Some(speed),
            ..Element::default()
        }
    }

    fn straight_element(speed: f64) -> Element {
        Element {
            element_type: Some("straight".into()),
            cant: Some(0.0),
            speed: Some(speed),
            ..Element::default()
        }
    }

    /// Which way arc `i` turns: as the corner turns for a compound curve, as its sign says for reverse curves.
    fn sign(&self, lines: &Lines, i: usize) -> f64 {
        if self.ask.mixed() { self.ask.arcs[i].sign } else { lines.side }
    }

    /// The cant of each arc at `radii` and the shortest and longest length of each piece laid (`Ask::slots`).
    fn layout(&self, lines: &Lines, radii: &[f64]) -> (Vec<f64>, Vec<(f64, f64)>) {
        let n = radii.len();
        let cants: Vec<f64> = (0..n)
            .map(|i| self.ask.arcs[i].cant.unwrap_or_else(|| auto_cant(self.v(i), radii[i], &self.model)))
            .collect();
        let signed = |i: usize| self.sign(lines, i) * radii[i];
        let el = |i: usize| self.arc_element(signed(i), cants[i], self.v(i));
        let bounds = self
            .ask
            .slots
            .iter()
            .map(|&Slot { joint: j, part }| {
                if part == Part::Gap {
                    return match self.ask.gaps[j] {
                        Some(g) => (g, g),
                        None => (0.0, f64::INFINITY),
                    };
                }
                let mode = self.ask.ramps[j];
                if mode == Ramp::None {
                    return (0.0, 0.0);
                }
                let v = self.joint_v(j);
                let arc_before = j > 0 && part != Part::In;
                let arc_after = j < n && part != Part::Out;
                let prev = if arc_before { el(j - 1) } else { Self::straight_element(v) };
                let next = if arc_after { el(j) } else { Self::straight_element(v) };
                let r1 = arc_before.then(|| signed(j - 1));
                let found = transition_lengths(Some(&prev), Some(&next), r1, self.form(j).id(), v, &self.rules.reg, &self.rules.discretion).ok();
                let length = found.as_ref().and_then(|f| if mode == Ramp::Regular { f.regular } else { f.minimum });
                let shortest = length.unwrap_or(0.0).max(0.0);
                (shortest, found.and_then(|f| f.longest).unwrap_or(f64::INFINITY).max(shortest))
            })
            .collect();
        (cants, bounds)
    }

    /// Each piece's length: no transition where none is asked for, else its
    /// shortest and its stretch, no longer than its longest; a straight between
    /// reverse arcs as long as asked, or its stretch where free.
    fn ramp_lengths(&self, bounds: &[(f64, f64)], ramps: &Ramps) -> Vec<f64> {
        (0..bounds.len())
            .map(|j| {
                let (lo, hi) = bounds[j];
                let slot = self.ask.slots[j];
                if slot.part != Part::Gap && self.ask.ramps[slot.joint] == Ramp::None {
                    return 0.0;
                }
                match ramps {
                    Ramps::Stretch(s) => (lo + lo.max(STRETCH_UNIT) * s[j].max(0.0)).min(hi),
                    Ramps::Fixed(l) => l[j].clamp(lo, hi),
                }
            })
            .collect()
    }

    /// Where a reverse curve begins on the departure's line, to start from: where the old curve began.
    fn entry0(&self) -> f64 {
        let (a, b) = (self.picks[0].start, self.picks[0].end);
        (b.0 - a.0).hypot(b.1 - a.1)
    }

    /// The curve at `radii`, its shape — for a compound curve the shares of
    /// the corner's turn left to the arcs (logs of each weight against the
    /// last's), for reverse curves where it begins and the sweeps of the arcs
    /// between the first and the last ([`Search::lay_mixed`]) —, the pieces as
    /// long as `ramps` makes them.
    fn lay(&self, lines: &Lines, radii: &[f64], shape: &[f64], ramps: &Ramps) -> Option<Laid> {
        if self.ask.mixed() {
            return self.lay_mixed(lines, radii, shape, ramps);
        }
        let n = radii.len();
        let mut weights: Vec<f64> = shape.iter().map(|x| x.clamp(-30.0, 30.0).exp()).collect();
        weights.push(1.0);
        let (cants, bounds) = self.layout(lines, radii);
        let ramps = self.ramp_lengths(&bounds, ramps);
        let phi: f64 = (0..=n)
            .map(|j| {
                let k1 = if j == 0 { 0.0 } else { 1.0 / radii[j - 1] };
                let k2 = if j == n { 0.0 } else { 1.0 / radii[j] };
                ramps[j] * (k1 + k2) / 2.0
            })
            .sum();
        let left = lines.turn.abs() - phi;
        if left <= 1e-6 {
            return None;
        }
        let total: f64 = weights.iter().sum();
        let thetas: Vec<f64> = weights.iter().map(|w| w / total * left).collect();
        let types: Vec<Profile> = (0..=n).map(|j| self.form(j)).collect();
        let fit = fit_compound_group(
            lines.p1,
            lines.d1,
            lines.b1,
            lines.p2,
            lines.d2,
            lines.b2,
            radii,
            &thetas[..n - 1],
            &ramps,
            &types,
        )?;
        let elements = self.chain(lines, &fit, &cants)?;
        let arc_ends = fit
            .segments
            .iter()
            .filter_map(|s| match s {
                Segment::Arc { start, end, .. } => Some((*start, *end)),
                _ => None,
            })
            .collect();
        Some(Laid {
            elements,
            arc_lengths: fit.thetas.iter().zip(radii).map(|(t, r)| t * r).collect(),
            radii: radii.to_vec(),
            signs: vec![lines.side; n],
            cants,
            ramps,
            shortest: bounds.iter().map(|b| b.0).collect(),
            longest: bounds.iter().map(|b| b.1).collect(),
            arc_ends,
            entry: fit.entry_len,
            exit: fit.exit_len,
        })
    }

    /// Reverse curves at `radii`: `shape` where the curve begins on the
    /// departure's line (in [`ENTRY_UNIT`]s from where the old one began),
    /// then the log of each sweep of the arcs between the first and the last;
    /// the pieces as long as `ramps` makes them.
    fn lay_mixed(&self, lines: &Lines, radii: &[f64], shape: &[f64], ramps: &Ramps) -> Option<Laid> {
        let n = radii.len();
        let (cants, bounds) = self.layout(lines, radii);
        let mut ramps = self.ramp_lengths(&bounds, ramps);
        let signs: Vec<f64> = (0..n).map(|i| self.sign(lines, i)).collect();
        let signed: Vec<f64> = (0..n).map(|i| signs[i] * radii[i]).collect();
        let mut joints = Vec::with_capacity(n + 1);
        let mut k = 0;
        for j in 0..=n {
            let profile = self.form(j);
            if self.ask.reverse(j) {
                // A Gleisschere: the second ramp of the first's gradient, both at least their shortest.
                let (u1, u2) = (cants[j - 1].abs(), cants[j].abs());
                if self.scissor(j) && u1 > 0.0 && u2 > 0.0 {
                    ramps[k] = ramps[k].max(bounds[k + 2].0 * u1 / u2);
                    ramps[k + 2] = ramps[k] * u2 / u1;
                }
                joints.push(Joint::Reverse {
                    out: ramps[k],
                    gap: ramps[k + 1],
                    inn: ramps[k + 2],
                    profile,
                });
                k += 3;
            } else {
                joints.push(Joint::Plain { length: ramps[k], profile });
                k += 1;
            }
        }
        let s_entry = self.entry0() + ENTRY_UNIT * shape[0];
        let mid: Vec<f64> = shape[1..].iter().map(|x| x.clamp(-30.0, 2.0).exp()).collect();
        let fit = fit_mixed_group(lines.p1, lines.d1, lines.b1, lines.p2, lines.d2, lines.b2, &signed, &mid, &joints, s_entry)?;
        let elements = self.chain(lines, &fit, &cants)?;
        let arc_ends = fit
            .segments
            .iter()
            .filter_map(|s| match s {
                Segment::Arc { start, end, .. } => Some((*start, *end)),
                _ => None,
            })
            .collect();
        Some(Laid {
            elements,
            arc_lengths: fit.thetas.iter().zip(radii).map(|(t, r)| t * r).collect(),
            radii: radii.to_vec(),
            signs,
            cants,
            ramps,
            shortest: bounds.iter().map(|b| b.0).collect(),
            longest: bounds.iter().map(|b| b.1).collect(),
            arc_ends,
            entry: fit.entry_len,
            exit: fit.exit_len,
        })
    }

    /// The shape of a curve laid, as [`Search::lay`] takes it.
    fn shape_of(&self, laid: &Laid) -> Vec<f64> {
        let n = laid.radii.len();
        let turns: Vec<f64> = laid.arc_lengths.iter().zip(&laid.radii).map(|(l, r)| (l / r).max(1e-9)).collect();
        if self.ask.mixed() {
            let mut x = vec![(laid.entry - self.entry0()) / ENTRY_UNIT];
            x.extend(turns[1..n - 1].iter().map(|t| t.ln()));
            x
        } else {
            (0..n - 1).map(|i| (turns[i] / turns[n - 1]).ln()).collect()
        }
    }

    /// The fitted curve as a chain: the departure's straight up to it, its
    /// pieces, the arrival's straight on from it.
    fn chain(&self, lines: &Lines, fit: &GroupFit, cants: &[f64]) -> Option<Vec<El>> {
        let (dep, arr) = (&self.picks[0], &self.picks[1]);
        let mut els = self.outer[0].clone();
        if fit.entry_len > 1e-6 {
            let mut s = straight(lines.p1, fit.cl_start, Role::Dep);
            s.speed = Some(dep.speed);
            s.cant = Some(0.0);
            els.push(s);
        }
        // A Gleisschere's two ramps state their cants: the lift of both rails at
        // the joint, signed as each ramp's own (LP.UB.10).
        let mut scissors: std::collections::HashMap<usize, (f64, f64)> = std::collections::HashMap::new();
        if self.ask.mixed() {
            let mut arcs_before = 0;
            for (k, w) in fit.segments.windows(2).enumerate() {
                if let Segment::Arc { .. } = w[0] {
                    arcs_before += 1;
                }
                let (
                    Segment::Transition {
                        length: l1,
                        r1: Some(ra),
                        r2: None,
                        ..
                    },
                    Segment::Transition {
                        length: l2,
                        r1: None,
                        r2: Some(rb),
                        ..
                    },
                ) = (&w[0], &w[1])
                else {
                    continue;
                };
                let j = arcs_before;
                if j == 0 || j >= cants.len() || !self.scissor(j) {
                    continue;
                }
                let (u1, u2) = (cants[j - 1].abs(), cants[j].abs());
                if u1 <= 0.0 || u2 <= 0.0 {
                    continue;
                }
                let lift = u1 * l2 / (l1 + l2);
                scissors.insert(k, (u1.copysign(*ra), lift.copysign(*ra)));
                scissors.insert(k + 1, (lift.copysign(*rb), u2.copysign(*rb)));
            }
        }
        // Each arc at its speed, each transition at the faster of its neighbours'.
        let mut arc_i = 0;
        for (k, seg) in fit.segments.iter().enumerate() {
            let next = fit.segments.get(k + 1);
            let (to, to_bearing) = match next {
                Some(s) => s.start_and_bearing(),
                None => (fit.cl_end, lines.b2),
            };
            let speed = match seg {
                Segment::Transition { .. } | Segment::Straight { .. } => self.joint_v(arc_i),
                Segment::Arc { .. } => self.v(arc_i),
            };
            let mut el = match seg {
                Segment::Transition {
                    start,
                    bearing,
                    length,
                    r1,
                    r2,
                    profile,
                } => transition(*start, *bearing, *length, *r1, *r2, *profile, Some(to), Some(to_bearing)),
                Segment::Arc { start, end, signed_r, .. } => {
                    let mut a = arc(*start, *end, *signed_r, Role::New).ok()?;
                    a.cant = Some(cants[arc_i].copysign(*signed_r));
                    arc_i += 1;
                    a
                }
                // The straight between two arcs that turn opposite ways.
                Segment::Straight { start, end, .. } => {
                    let mut s = straight(*start, *end, Role::New);
                    s.cant = Some(0.0);
                    s
                }
            };
            el.speed = Some(speed);
            el.cant_ends = scissors.get(&k).copied();
            els.push(el);
        }
        if fit.exit_len > 1e-6 {
            let mut s = straight(fit.cl_end, lines.p2, Role::Arr);
            s.speed = Some(arr.speed);
            s.cant = Some(0.0);
            els.push(s);
        }
        els.extend(self.outer[1].iter().cloned());
        Some(els)
    }

    /// How far short of its speed each arc held to it falls [km/h].
    fn speed_short(&self, laid: &Laid) -> Vec<f64> {
        (0..laid.radii.len())
            .map(|i| {
                if self.bound(i) {
                    (self.v(i) - self.permitted(i, laid.radii[i], laid.cants[i])).max(0.0)
                } else {
                    0.0
                }
            })
            .collect()
    }

    /// The radius ranges as the speeds narrow them: each arc held to its
    /// speed with the cant asked for — or the most there is — reaching it
    /// with its deficiency. None where a range has nothing left.
    fn narrowed(&self) -> Option<Ask> {
        let mut ask = self.ask.clone();
        for (i, a) in ask.arcs.iter_mut().enumerate() {
            if !self.bound(i) {
                continue;
            }
            let u = a.cant.unwrap_or(self.rules.reg.u_max(false));
            a.r_min = a.r_min.max(self.radius_needed(i, u).ceil());
            if a.r_min > a.r_max {
                return None;
            }
        }
        Some(ask)
    }

    /// The station on the old axis nearest to a point.
    fn station_of(&self, p: Pt) -> f64 {
        self.reference.tree.nearest(p, 1).first().map_or(0.0, |&i| self.reference.station[i])
    }

    /// Each arc's first and last station on the old axis.
    fn arc_stations(&self, laid: &Laid) -> Vec<(f64, f64)> {
        laid.arc_ends.iter().map(|(a, b)| (self.station_of(*a), self.station_of(*b))).collect()
    }

    /// How far a curve misses what it is held to [m]: the straights it must
    /// start and end on, the shortest arc, the stretches the arcs are held to.
    fn misses(&self, laid: &Laid) -> f64 {
        let mut miss = (-laid.entry).max(0.0) + (-laid.exit).max(0.0);
        miss += laid.arc_lengths.iter().map(|l| (self.l_min - l).max(0.0)).sum::<f64>();
        // A km/h short counts as a metre missed.
        miss += self.speed_short(laid).iter().sum::<f64>();
        for (i, (a, b)) in self.arc_stations(laid).into_iter().enumerate() {
            let ask = &self.ask.arcs[i];
            if let Some(f) = ask.from {
                miss += (f - a.min(b)).max(0.0);
            }
            if let Some(t) = ask.to {
                miss += (a.max(b) - t).max(0.0);
            }
        }
        miss
    }

    fn candidate(&self, lines: &Lines, radii: &[f64], shape: &[f64], ramps: &Ramps, level: Level) -> Option<Cand> {
        let laid = self.lay(lines, radii, shape, ramps)?;
        let poly = chain_polyline(&laid.elements);
        if poly.len() < 2 {
            return None;
        }
        let dev = measure(self.reference, &poly, level);
        let miss = self.misses(&laid);
        let forbidden = forbidden(self.rules, &self.picks, &laid.elements);
        Some(Cand {
            laid,
            poly,
            left: dev.left,
            right: dev.right,
            rms: dev.rms,
            miss,
            forbidden,
        })
    }

    /// The pieces whose lengths are searched: the transitions asked for, the straights between reverse arcs left free.
    fn ramped(&self) -> Vec<usize> {
        (0..self.ask.slots.len())
            .filter(|&k| {
                let Slot { joint, part } = self.ask.slots[k];
                match part {
                    Part::Gap => self.ask.gaps[joint].is_none(),
                    // A Gleisschere's second ramp follows from its first.
                    Part::In if self.scissor(joint) => false,
                    _ => self.ask.ramps[joint] != Ramp::None,
                }
            })
            .collect()
    }

    /// The variables of a search: per arc with a range its radius on a log
    /// scale through a logistic, then the curve's shape (n − 1 values, see
    /// [`Search::lay`]), per piece searched the root of its stretch — less
    /// what `held` holds.
    fn decode(&self, x: &[f64], held: Held) -> (Vec<f64>, Vec<f64>, Ramps) {
        let n = self.ask.arcs.len();
        let mut k = 0;
        let radii = match held {
            Held::Shape(r, _) => r.to_vec(),
            _ => self
                .ask
                .arcs
                .iter()
                .map(|a| {
                    if a.r_max - a.r_min < 1e-9 {
                        return a.r_min;
                    }
                    let y = x[k];
                    k += 1;
                    a.r_min * (a.r_max / a.r_min).powf(1.0 / (1.0 + (-y).exp()))
                })
                .collect(),
        };
        let shape = x[k..k + n - 1].to_vec();
        k += n - 1;
        let ramps = match held {
            Held::Shape(_, l) => Ramps::Fixed(l.to_vec()),
            Held::Stretches(roots) => Ramps::Stretch(self.stretches(roots)),
            Held::Nothing => Ramps::Stretch(self.stretches(&x[k..])),
        };
        (radii, shape, ramps)
    }

    /// Each piece's stretch from the roots of the pieces searched.
    fn stretches(&self, roots: &[f64]) -> Vec<f64> {
        let mut s = vec![0.0; self.ask.slots.len()];
        for (&j, y) in self.ramped().iter().zip(roots) {
            s[j] = y * y;
        }
        s
    }

    fn encode_radius(a: &ArcAsk, r: f64) -> f64 {
        let t = ((r.clamp(a.r_min, a.r_max) / a.r_min).ln() / (a.r_max / a.r_min).ln()).clamp(0.02, 0.98);
        (t / (1.0 - t)).ln()
    }

    /// Where the searches start — the radii and the shape, and the pieces'
    /// stretches (their roots): the old arcs, transitions and straights where
    /// the request names them, else the middle of each range, equal shares
    /// (a reverse curve where the old one began, the arcs between of a small
    /// sweep) and the pieces at their shortest.
    fn starts(&self, lines: &Lines) -> Vec<(Vec<f64>, Vec<f64>)> {
        let n = self.ask.arcs.len();
        let free: Vec<&ArcAsk> = self.ask.arcs.iter().filter(|a| a.r_max - a.r_min >= 1e-9).collect();
        let mut out = Vec::new();
        let mixed = self.ask.mixed();
        let shares = |lens: Option<Vec<f64>>| -> Vec<f64> {
            if mixed {
                let mut x = vec![0.0];
                x.extend((1..n - 1).map(|i| lens.as_ref().map_or(MID_SWEEP, |l| l[i].max(1e-6)).ln()));
                return x;
            }
            match lens {
                Some(l) if l.iter().all(|v| *v > 0.0) => (0..n - 1).map(|i| (l[i] / l[n - 1]).ln()).collect(),
                _ => vec![0.0; n - 1],
            }
        };
        let even = shares(None);
        let old_r: Vec<f64> = free.iter().map(|a| a.r0.map_or(0.0, |r| Self::encode_radius(a, r))).collect();
        // The old arcs' turns: length over radius.
        let old_turns: Option<Vec<f64>> = self.ask.arcs.iter().map(|a| Some(a.l0? / a.r0?)).collect();
        let ramped = self.ramped();
        let shortest_ramps = vec![0.0; ramped.len()];
        // The old transitions as stretches beyond their shortest at the old
        // radii — at a reverse joint each half of the two —, the old straights
        // between reverse arcs as theirs.
        let old_ramps = match (&self.ask.t0, self.ask.arcs.iter().map(|a| a.r0).collect::<Option<Vec<f64>>>()) {
            (Some(t0), Some(r0)) => {
                let (_, bounds) = self.layout(lines, &r0);
                ramped
                    .iter()
                    .map(|&k| {
                        let (lo, hi) = bounds[k];
                        let Slot { joint, part } = self.ask.slots[k];
                        let old = match part {
                            Part::Whole => t0[joint],
                            Part::Out | Part::In => t0[joint] / 2.0,
                            Part::Gap => self.ask.g0.as_ref().map_or(0.0, |g| g[joint]),
                        };
                        ((old.min(hi) - lo).max(0.0) / lo.max(STRETCH_UNIT)).sqrt()
                    })
                    .collect()
            }
            _ => shortest_ramps.clone(),
        };
        let mut push = |r: &[f64], w: Vec<f64>, t: &[f64]| {
            let mut x = r.to_vec();
            x.extend(w);
            let start = (x, t.to_vec());
            if !out.contains(&start) {
                out.push(start);
            }
        };
        push(&old_r, shares(old_turns), &old_ramps);
        push(&vec![0.0; free.len()], even.clone(), &shortest_ramps);
        push(&vec![-1.5; free.len()], even.clone(), &shortest_ramps);
        push(&vec![1.5; free.len()], even.clone(), &shortest_ramps);
        out
    }

    /// The best variables for `score` and their score, from each of `starts`.
    fn search(&self, lines: &Lines, starts: &[Vec<f64>], held: Held, level: Level, score: &dyn Fn(&Cand) -> f64) -> Option<(f64, Vec<f64>)> {
        self.search_with(lines, starts, held, level, score, EVALS_PER_DIM)
    }

    /// [`Search::search`] with at most `evals` evaluations per variable and start.
    fn search_with(&self, lines: &Lines, starts: &[Vec<f64>], held: Held, level: Level, score: &dyn Fn(&Cand) -> f64, evals: usize) -> Option<(f64, Vec<f64>)> {
        let f = |x: &[f64]| -> f64 {
            let (radii, shape, ramps) = self.decode(x, held);
            match self.candidate(lines, &radii, &shape, &ramps, level) {
                Some(c) => score(&c) + MISS * c.miss + TOL_MISS * self.tol.excess(c.left, c.right) + if c.forbidden { RULE_PENALTY } else { 0.0 },
                None => PENALTY,
            }
        };
        let mut best: Option<(f64, Vec<f64>)> = None;
        for x0 in starts {
            if x0.is_empty() {
                let v = f(x0);
                if best.as_ref().is_none_or(|(b, _)| v < *b) {
                    best = Some((v, x0.clone()));
                }
                continue;
            }
            let dim = x0.len();
            let mut simplex = vec![x0.clone()];
            for k in 0..dim {
                let mut y = x0.clone();
                y[k] += 0.5;
                simplex.push(y);
            }
            let m = nelder_mead(
                |x| f(x),
                x0,
                &NelderMead {
                    initial_simplex: Some(simplex),
                    xatol: 1e-4,
                    fatol: 1e-7,
                    maxfev: evals * dim,
                    maxiter: None,
                },
            );
            if best.as_ref().is_none_or(|(b, _)| m.fun < *b) {
                best = Some((m.fun, m.x));
            }
        }
        best.filter(|(v, _)| *v < PENALTY)
    }

    /// The curve that fits the old axis best: least squares — the radii and
    /// shares from each start with the transitions held, then from the best
    /// with them free —, then the largest deviation with the transitions
    /// held as they came out, then the radii and the
    /// transitions' lengths in centimetres (a transition at its shortest kept
    /// there) with the shares fitted again.
    fn best(&self, lines: &Lines) -> Option<Cand> {
        let rms = |c: &Cand| c.rms;
        let (_, (x, roots)) = self
            .starts(lines)
            .into_iter()
            .filter_map(|(x0, roots)| {
                let (v, x) = self.search(lines, &[x0], Held::Stretches(&roots), Level::Coarse, &rms)?;
                Some((v, (x, roots)))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))?;
        let (x, roots) = if self.ramped().is_empty() {
            (x, roots)
        } else {
            let k = x.len();
            let mut all = x;
            all.extend(roots);
            let (_, all) = self.search(lines, &[all], Held::Nothing, Level::Coarse, &rms)?;
            (all[..k].to_vec(), all[k..].to_vec())
        };
        self.polish(lines, x, &roots)
    }

    /// A fit finished: the largest deviation with the pieces' stretches held
    /// (`roots`), then the radii rounded to whole metres and the pieces'
    /// lengths to centimetres (one at its shortest kept there) with the shape
    /// fitted again.
    fn polish(&self, lines: &Lines, x: Vec<f64>, roots: &[f64]) -> Option<Cand> {
        self.polish_with(lines, x, roots, EVALS_PER_DIM)
    }

    /// [`Search::polish`] with at most `evals` evaluations per variable and search.
    fn polish_with(&self, lines: &Lines, x: Vec<f64>, roots: &[f64], evals: usize) -> Option<Cand> {
        // The largest deviation as the tolerance weighs it — either side against its own.
        let max = |c: &Cand| self.tol.usage(c.left, c.right) * self.tol.largest() + 0.1 * c.rms;
        // The largest deviation with the transitions as least squares left them.
        let (_, x) = self.search_with(lines, &[x], Held::Stretches(roots), Level::Fine, &max, evals)?;
        let (radii, shape, ramps) = self.decode(&x, Held::Stretches(roots));
        let whole: Vec<f64> = radii
            .iter()
            .zip(&self.ask.arcs)
            .map(|(r, a)| {
                let lo = a.r_min.ceil();
                let hi = a.r_max.floor();
                if lo > hi { *r } else { r.round().clamp(lo, hi) }
            })
            .collect();
        let (_, bounds) = self.layout(lines, &radii);
        let found = self.ramp_lengths(&bounds, &ramps);
        let (_, whole_bounds) = self.layout(lines, &whole);
        // Centimetres within the bounds at the whole radii; one at its shortest stays there.
        let cm = |l: f64, f: fn(f64) -> f64| f(l * 100.0) / 100.0;
        let lengths: Vec<f64> = (0..found.len())
            .map(|j| {
                let (lo, hi) = whole_bounds[j];
                if found[j] - bounds[j].0 < 0.005 {
                    lo
                } else if cm(found[j], f64::round) <= hi {
                    cm(found[j], f64::round).max(lo)
                } else {
                    cm(hi, f64::floor).max(lo)
                }
            })
            .collect();
        let held = Held::Shape(&whole, &lengths);
        let xw = self
            .search_with(lines, std::slice::from_ref(&shape), held, Level::Fine, &max, evals)
            .map_or(shape, |(_, x)| x);
        let (_, shape, ramps) = self.decode(&xw, held);
        self.candidate(lines, &whole, &shape, &ramps, Level::Fine)
    }

    fn spacing(&self, els: &[El]) -> Option<Map<String, Json>> {
        let (neighbour, spacing, d_min) = self.clearance.as_ref()?;
        Some(described(check(els, neighbour, spacing, *d_min, &|el: &El| el.cant.unwrap_or(0.0)), *d_min))
    }

    /// The answer: {"solutions": [one], "tolerance"} or {"error", "params"}.
    pub(crate) fn answer(&self) -> Json {
        let Some(lines) = self.lines() else {
            return json!({"error": "reconnect_error_parallel", "params": {}});
        };
        let Some(ask) = self.narrowed() else {
            return json!({"error": "reconnect_error_no_fit", "params": {}});
        };
        // Searched with the ranges the speeds leave; everything else as asked.
        let narrowed = Search {
            ask,
            reference: self.reference,
            clearance: self.clearance,
            model: self.model.clone(),
            picks: self.picks.clone(),
            outer: self.outer.clone(),
            ..*self
        };
        if let Some(adjust) = self.adjust {
            return match narrowed.best_adjusted(adjust) {
                Some((search, cand)) => search.answer_with(cand),
                None => json!({"error": "reconnect_error_no_fit", "params": {}}),
            };
        }
        match narrowed.best(&lines) {
            Some(cand) => narrowed.answer_with(cand),
            None => json!({"error": "reconnect_error_no_fit", "params": {}}),
        }
    }

    /// This search with the straights where the curves beyond them, adjusted to `values`, leave them.
    fn with_values(&self, adjust: &Adjust, values: &crate::reconnect_adjust::Values) -> Option<Search<'a, 'k>> {
        let (picks, outer) = rebuilt_all(&self.picks, adjust, values)?;
        Some(Search {
            picks,
            outer,
            ask: self.ask.clone(),
            model: self.model.clone(),
            ..*self
        })
    }

    /// The curve between the two straights with the curves beyond them
    /// adjusted (reconnect_adjust.rs): from the best with them as they are,
    /// the neighbours' values, the radii and the shares fitted together by
    /// least squares with the transitions held as they came out; the
    /// neighbours rounded, the curve laid again at the straights they leave.
    /// The better of the two, as they are and adjusted, by what they miss,
    /// whether within the tolerance and the largest deviation.
    fn best_adjusted(&self, adjust: &Adjust) -> Option<(Search<'a, 'k>, Cand)> {
        let as_they_are = self.with_values(adjust, &start_values(adjust));
        let first = as_they_are.and_then(|s| {
            let lines = s.lines()?;
            let cand = s.best(&lines)?;
            Some((s, cand))
        });
        // The curve's variables from the first: radii (where free) and shape; its transitions' stretches from the old ones.
        let lines0 = self.with_values(adjust, &start_values(adjust))?.lines()?;
        let (start0, roots0) = self.starts(&lines0).into_iter().next()?;
        let inner0 = match &first {
            Some((_, c)) => {
                let mut x: Vec<f64> = self
                    .ask
                    .arcs
                    .iter()
                    .zip(&c.laid.radii)
                    .filter(|(a, _)| a.r_max - a.r_min >= 1e-9)
                    .map(|(a, r)| Self::encode_radius(a, *r))
                    .collect();
                x.extend(self.shape_of(&c.laid));
                x
            }
            None => start0,
        };
        // The neighbours from where each fits the old axis on its own.
        let (mut z0, mut steps) = x_of(adjust, &fit_sides(self.rules, &self.picks, adjust, self.reference));
        let outer_dims = z0.len();
        steps.extend(std::iter::repeat_n(0.5, inner0.len() + roots0.len()));
        z0.extend(inner0);
        z0.extend(roots0);
        let z = self.fit_joint(adjust, z0, &steps, outer_dims);
        // The radii in whole metres, then the lengths and the curve fitted again with them held, in centimetres.
        let held = held_radii(adjust, &values_of(adjust, &z).0);
        let (mut z1, mut steps1) = x_of(&held, &values_of(adjust, &z).0);
        let held_dims = z1.len();
        steps1.extend(std::iter::repeat_n(0.5, z.len() - outer_dims));
        z1.extend_from_slice(&z[outer_dims..]);
        let mut z1 = self.fit_joint(&held, z1, &steps1, held_dims);
        rounded(&held, &mut z1[..held_dims]);
        let (values, _, _) = values_of(&held, &z1);
        let adjust = &held;
        let second = self.with_values(adjust, &values).and_then(|s| {
            let lines = s.lines()?;
            let cand = s.best(&lines)?;
            Some((s, cand))
        });
        let key = |c: &Cand| (c.forbidden, c.miss > 1e-3, !self.tol.within(c.left, c.right), self.tol.usage(c.left, c.right));
        match (first, second) {
            (Some(a), Some(b)) => Some(if key(&b.1) < key(&a.1) { b } else { a }),
            (a, b) => a.or(b),
        }
    }

    /// The neighbours and the curve between the straights fitted together by
    /// least squares, from `z0` (the neighbours' `outer_dims` variables, then
    /// the curve's radii, shares and transitions' stretches) — twice, the
    /// second from where the first stopped: a simplex this wide easily
    /// collapses short of the valley's floor.
    fn fit_joint(&self, adjust: &Adjust, z0: Vec<f64>, steps: &[f64], outer_dims: usize) -> Vec<f64> {
        let f = |z: &[f64]| -> f64 {
            let (values, miss, _) = values_of(adjust, z);
            let Some(s) = self.with_values(adjust, &values) else { return PENALTY };
            let Some(lines) = s.lines() else { return PENALTY };
            let (radii, shape, ramps) = s.decode(&z[outer_dims..], Held::Nothing);
            match s.candidate(&lines, &radii, &shape, &ramps, Level::Coarse) {
                Some(c) => {
                    c.rms + MISS * c.miss + ADJUST_MISS * miss + TOL_MISS * self.tol.excess(c.left, c.right) + if c.forbidden { RULE_PENALTY } else { 0.0 }
                }
                None => PENALTY,
            }
        };
        let mut z = z0;
        for _ in 0..2 {
            let mut simplex = vec![z.clone()];
            for (i, st) in steps.iter().enumerate() {
                let mut y = z.clone();
                y[i] += st;
                simplex.push(y);
            }
            z = nelder_mead(
                f,
                &z,
                &NelderMead {
                    initial_simplex: Some(simplex),
                    xatol: 1e-3,
                    fatol: 1e-7,
                    maxfev: ADJUST_EVALS * z.len(),
                    maxiter: None,
                },
            )
            .x;
        }
        z
    }

    /// The answer for the curve found: {"solutions": [one], "tolerance"}.
    fn answer_with(&self, cand: Cand) -> Json {
        if continuous(&cand.laid.elements).is_err() {
            return json!({"error": "reconnect_error_no_fit", "params": {}});
        }
        let dev = measure(self.reference, &cand.poly, Level::All);
        let offsets = dev.offsets.unwrap_or_default();
        let j = (0..offsets.len()).fold(0, |b, i| if offsets[i].abs() > offsets[b].abs() { i } else { b });
        let stations = self.arc_stations(&cand.laid);
        let arcs: Vec<Json> = (0..cand.laid.radii.len())
            .map(|i| {
                let (a, b) = stations[i];
                let ask = &self.ask.arcs[i];
                let kept = ask.from.is_none_or(|f| a.min(b) >= f - RANGE_TOL) && ask.to.is_none_or(|t| a.max(b) <= t + RANGE_TOL);
                json!({
                    "radius": cand.laid.signs[i] * cand.laid.radii[i], "cant": cand.laid.cants[i], "length": round_to(cand.laid.arc_lengths[i], 3),
                    "speed": self.v(i), "permitted": round_to(self.permitted(i, cand.laid.radii[i], cand.laid.cants[i]), 1),
                    "from": round_to(a.min(b), 2), "to": round_to(a.max(b), 2), "kept": kept,
                    "long": cand.laid.arc_lengths[i] >= self.l_min - 1e-6,
                })
            })
            .collect();
        let fast = self.speed_short(&cand.laid).iter().all(|s| *s <= 1e-6);
        let placed = arcs.iter().all(|a| a["kept"] == true && a["long"] == true) && cand.laid.entry >= -1e-6 && cand.laid.exit >= -1e-6 && fast;
        // Per joint its transition — at a reverse joint the one out of the arc
        // before, the straight between (`gap`) and the one into the arc after.
        let piece = |k: usize| {
            let (l, s, h) = (cand.laid.ramps[k], cand.laid.shortest[k], cand.laid.longest[k]);
            (round_to(l, 3), round_to(s, 3), if h.is_finite() { json!(round_to(h, 3)) } else { Json::Null })
        };
        let transitions: Vec<Json> = (0..self.ask.ramps.len())
            .map(|j| {
                let m = self.ask.ramps[j];
                let k = self.ask.slots.iter().position(|s| s.joint == j).unwrap_or(0);
                let (l, s, h) = piece(k);
                let mut t = json!({ "mode": m.id(), "form": self.form(j).id(), "length": l, "shortest": s, "longest": h });
                if self.ask.reverse(j) {
                    let (gap, _, _) = piece(k + 1);
                    // A Gleisschere: the lift of both rails at the joint.
                    let (u1, u2) = (cand.laid.cants[j - 1].abs(), cand.laid.cants[j].abs());
                    let (l1, l2) = (cand.laid.ramps[k], cand.laid.ramps[k + 2]);
                    if self.scissor(j) && u1 > 0.0 && u2 > 0.0 && l1 + l2 > 0.0 {
                        t["scissor"] = json!(round_to(u1 * l2 / (l1 + l2), 1));
                    }
                    let (li, si, hi) = piece(k + 2);
                    t["gap"] = json!(gap);
                    t["lengthIn"] = json!(li);
                    t["shortestIn"] = json!(si);
                    t["longestIn"] = hi;
                }
                t
            })
            .collect();
        let mut sol = Solution {
            elements: cand.laid.elements,
            info: Info {
                arc_length: Some(cand.laid.arc_lengths.iter().sum()),
                compound: Some(cand.laid.radii.len() > 1),
                ..Info::default()
            },
            dep_pick: 0,
            ends: [End::End, End::Start],
            reverse_dep: false,
            reverse_arr: false,
            lengths: None,
            rebuilt: 0.0,
            alternative: false,
            arc_join: None,
            mixed_join: None,
            findings: Vec::new(),
            worst: None,
            judged: false,
            extra: Map::new(),
        };
        judge(self.rules, &mut sol, &self.picks);
        sol.rebuilt = cost(&sol, &self.picks);
        let spacing = self.spacing(&sol.elements);
        let adjusted = self.adjust.map(|a| adjusted_info(a, &self.picks, &self.outer, &sol.elements));
        let worst_at = self.reference.pts[j];
        sol.extra.insert(
            "reconnect".into(),
            json!({
                "variant": {"lengths": "arcs", "arcJoin": "straight"},
                "radius": if cand.laid.radii.len() == 1 { json!(cand.laid.signs[0] * cand.laid.radii[0]) } else { Json::Null },
                "cant": cand.laid.cants.first().copied().unwrap_or(0.0),
                "arcs": arcs,
                "transitions": transitions,
                "placed": placed,
                "within": self.tol.within(dev.left, dev.right),
                "spacing": spacing.map(Json::Object),
                "max": round_to(dev.max, 4),
                "left": round_to(dev.left, 4),
                "right": round_to(dev.right, 4),
                "rms": round_to(dev.rms, 4),
                "worstAt": [round_to(worst_at.0, 3), round_to(worst_at.1, 3)],
                "worstStation": round_to(self.reference.station[j], 2),
                "band": band(self.reference, &offsets),
            }),
        );
        if let (Some(a), Some(r)) = (adjusted, sol.extra.get_mut("reconnect").and_then(Json::as_object_mut)) {
            r.insert("adjusted".into(), a);
        }
        json!({"solutions": [sol.to_json()], "tolerance": self.tol.largest()})
    }
}
