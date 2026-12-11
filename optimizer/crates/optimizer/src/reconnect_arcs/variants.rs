//! "Bestehende Elemente neu verbinden" by variants (decision 0029): between two
//! straights many different curves are laid, each its own topology — how many
//! arcs (the old count ± 2, 1 to [`MAX_ARCS`]; none added where the request
//! says `moreArcs: false`), at each joint a clothoid, a
//! Bloss curve or no transition, between reverse arcs a straight or none (two
//! clothoids meeting then laid as a Gleisschere, LP.UB.10) — its own design
//! speed and cants (the cants, forms and lengths each chosen one way for the
//! whole variant: one cant through a compound curve, a Bloss curve where the
//! cant changes, …; none above `maxCant` where the request gives one), and its
//! own start; each fitted briefly. Those that keep
//! the tolerance, the spacing, the speed asked for and the catalogue (nothing
//! from "Zustimmung erforderlich" on) are kept; the fastest of them and the
//! closest of all — those just beyond the tolerance too — are refined, each
//! with a few sub-variants; of those the fastest, the closest and the best
//! compromise between the two (on the Pareto front) are answered.
//!
//! The work comes in stages, each answering what the next is handed, so that
//! the app may share each stage out among several workers (each its own
//! module):
//!
//! * `sample` — variants `from..to` of `seed`: those kept, each with its genome,
//!   its fit and the highest design speed its curve permits, and those just
//!   beyond the tolerance (`kept: false`);
//! * `select` — the [`KEEP`] fastest of those kept and the [`KEEP`] closest of all;
//! * `refine` — each chosen with [`SUBS`] sub-variants, the best finished
//!   (whole metres, centimetres);
//! * `pick` — of all refined, the fastest, the closest and the compromise, laid
//!   again and answered as `reconnect` answers.

use super::{ArcAsk, Ask, Cand, Held, Lines, MAX_ARCS, Ramp, Ramps, Search};
use crate::clearance::auto_cant;
use crate::geometry::Profile;
use crate::numerics::Rng;
use crate::reconnect::{Common, Level, forbidden, read_common, round_to};
use crate::rules::Rules;
use crate::splice::{El, Pick, Role};
use serde_json::{Value as Json, json};

/// How many of the fastest and how many of the closest are refined.
pub const KEEP: usize = 30;
/// How many sub-variants each refines.
pub const SUBS: usize = 5;
/// How far beyond the tolerance a variant may lie and still be refined (as a share of it).
const NEAR: f64 = 3.0;
/// How many changes a chosen for its closeness is tried with before it is refined.
const IMPROVE: usize = 12;
/// How many variants a run tries, unless the request says.
pub const COUNT: usize = 1000;
/// A variant's brief fit and a sub-variant's: evaluations per variable.
const SAMPLE_EVALS: usize = 30;
const REFINE_EVALS: usize = 60;
/// A refined variant finished: evaluations per variable and search.
const POLISH_EVALS: usize = 60;
/// The radius range a variant's arcs are searched in, about the old arcs' radii.
const RANGE_BELOW: f64 = 0.4;
const RANGE_ABOVE: f64 = 2.5;
const R_LOWEST: f64 = 100.0;
const R_HIGHEST: f64 = 25_000.0;
/// How far a variant's cant may lie from the model's, all in all [mm].
const CANT_SPREAD: f64 = 60.0;
/// The step cants are chosen in [mm].
const CANT_STEP: f64 = 5.0;

fn bad(what: &str) -> String {
    format!("invalid request: {what}")
}

/// The forms a joint may be given.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Clothoid,
    Bloss,
    None,
}

impl Kind {
    fn parse(s: &str) -> Option<Kind> {
        match s {
            "clothoid" => Some(Kind::Clothoid),
            "bloss" => Some(Kind::Bloss),
            "none" => Some(Kind::None),
            _ => None,
        }
    }
}

/// One arc of a variant: which way it turns, its radius range, its cant (None
/// the one the cant model proposes at the variant's speed) and where its search
/// starts.
#[derive(Debug, Clone, PartialEq)]
struct Arc {
    sign: f64,
    r_min: f64,
    r_max: f64,
    cant: Option<f64>,
    r0: f64,
    l0: f64,
}

/// What makes a variant: its design speed, its arcs, per joint the shortest
/// its transition may be (or none), its form, and between reverse arcs the
/// straight (its length, None free).
#[derive(Debug, Clone, PartialEq)]
struct Genome {
    speed: f64,
    arcs: Vec<Arc>,
    ramps: Vec<Ramp>,
    forms: Vec<Profile>,
    gaps: Vec<Option<f64>>,
}

impl Genome {
    fn to_json(&self) -> Json {
        json!({
            "v": self.speed,
            "arcs": self.arcs.iter().map(|a| json!({"s": a.sign, "lo": a.r_min, "hi": a.r_max, "u": a.cant, "r0": a.r0, "l0": a.l0})).collect::<Vec<_>>(),
            "t": self.ramps.iter().map(|r| r.id()).collect::<Vec<_>>(),
            "f": self.forms.iter().map(|f| f.id()).collect::<Vec<_>>(),
            "g": self.gaps,
        })
    }

    fn from_json(g: &Json) -> Result<Genome, String> {
        let num = |v: &Json, k: &str| v.get(k).and_then(Json::as_f64).filter(|x| x.is_finite()).ok_or_else(|| bad("genome"));
        let arcs = g
            .get("arcs")
            .and_then(Json::as_array)
            .filter(|a| !a.is_empty() && a.len() <= MAX_ARCS)
            .ok_or_else(|| bad("genome"))?
            .iter()
            .map(|a| {
                Ok(Arc {
                    sign: num(a, "s")?.signum(),
                    r_min: num(a, "lo")?,
                    r_max: num(a, "hi")?,
                    cant: a.get("u").and_then(Json::as_f64),
                    r0: num(a, "r0")?,
                    l0: num(a, "l0")?,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let n = arcs.len();
        let list = |k: &str| g.get(k).and_then(Json::as_array).filter(|l| l.len() == n + 1).ok_or_else(|| bad("genome"));
        let ramps = list("t")?.iter().map(|t| Ramp::parse(t.as_str())).collect::<Result<Vec<_>, String>>()?;
        let forms = list("f")?
            .iter()
            .map(|f| match f.as_str() {
                Some("bloss") => Ok(Profile::Bloss),
                Some("clothoid") => Ok(Profile::Clothoid),
                _ => Err(bad("genome")),
            })
            .collect::<Result<Vec<_>, String>>()?;
        let gaps = list("g")?.iter().map(Json::as_f64).collect();
        Ok(Genome {
            speed: num(g, "v")?,
            arcs,
            ramps,
            forms,
            gaps,
        })
    }

    /// The request's arcs as this variant lays them, starting from the old
    /// transitions — all of them where it has the old count of arcs, else the
    /// first and the last — and from the old straights between reverse arcs.
    fn ask(&self, base: &Ask) -> Ask {
        let n = self.arcs.len();
        let n0 = base.arcs.len();
        let t0 = base.t0.as_ref().map(|t| {
            if n == n0 {
                t.clone()
            } else {
                (0..=n)
                    .map(|j| {
                        if j == 0 {
                            t[0]
                        } else if j == n {
                            t[n0]
                        } else {
                            0.0
                        }
                    })
                    .collect()
            }
        });
        let g0 = base.g0.clone().filter(|_| n == n0);
        let mut ask = Ask {
            arcs: self
                .arcs
                .iter()
                .map(|a| ArcAsk {
                    sign: a.sign,
                    r_min: a.r_min,
                    r_max: a.r_max,
                    cant: a.cant,
                    speed: None,
                    uf: None,
                    from: None,
                    to: None,
                    r0: Some(a.r0),
                    l0: Some(a.l0),
                })
                .collect(),
            ramps: self.ramps.clone(),
            forms: self.forms.iter().map(|f| Some(*f)).collect(),
            t0,
            gaps: self.gaps.clone(),
            g0,
            slots: Vec::new(),
        };
        ask.slots = ask.slots_of();
        ask
    }
}

/// Where a fit stands: the radii, the shape and the roots of the pieces' stretches.
#[derive(Debug, Clone, PartialEq)]
struct Fit {
    radii: Vec<f64>,
    shape: Vec<f64>,
    roots: Vec<f64>,
}

impl Fit {
    fn to_json(&self) -> Json {
        json!({"radii": self.radii, "shape": self.shape, "roots": self.roots})
    }

    fn from_json(v: &Json) -> Result<Fit, String> {
        let list = |k: &str| -> Result<Vec<f64>, String> {
            v.get(k)
                .and_then(Json::as_array)
                .ok_or_else(|| bad("fit"))?
                .iter()
                .map(|x| x.as_f64().filter(|x| x.is_finite()).ok_or_else(|| bad("fit")))
                .collect()
        };
        Ok(Fit {
            radii: list("radii")?,
            shape: list("shape")?,
            roots: list("roots")?,
        })
    }
}

/// What a request for variants states, read once.
struct Run<'r, 'k> {
    rules: &'r Rules<'k>,
    common: Common,
    model: crate::clearance::CantModel,
    /// The old arcs (the request's), to vary.
    base: Ask,
    /// The design speeds a variant may run at: the catalogue's, from the speed asked for to the cap.
    speeds: Vec<f64>,
    kinds: Vec<Kind>,
    /// The most cant a variant may have [mm]: the rulebook's, or less where the request says.
    u_max: f64,
    /// Whether a variant may have more arcs than the old curve.
    more_arcs: bool,
}

/// The answer to `reconnect_variants`: the request as `reconnect` takes it
/// between two straights, with `variants: {stage, …}`.
pub fn variants_payload(rules: &Rules, payload: &Json) -> Result<Json, String> {
    let mut common = read_common(payload)?;
    if common.picks.iter().any(|p| p.radius.is_some()) {
        return Err(bad("variants: both neighbours must be straights"));
    }
    let base = Ask::from_json(payload)?.ok_or_else(|| bad("arcs"))?;
    let v = &payload["variants"];
    // The most cant asked for: no cant laid above it, the model's proposals included.
    let u_max = match v.get("maxCant").and_then(Json::as_f64) {
        Some(u) if u >= 0.0 => rules.reg.u_max(false).min(u),
        Some(_) => return Err(bad("maxCant")),
        None => rules.reg.u_max(false),
    };
    if let Some(m) = common.model.as_mut() {
        m.max = m.max.min(u_max);
    }
    let more_arcs = v.get("moreArcs").and_then(Json::as_bool).unwrap_or(true);
    let model = common.model.clone().ok_or_else(|| bad("cantModel"))?;
    let speed = payload.get("speed").and_then(Json::as_f64).filter(|s| *s > 0.0).ok_or_else(|| bad("speed"))?;
    let cap = v.get("speedCap").and_then(Json::as_f64).unwrap_or(speed).max(speed);
    let speeds: Vec<f64> = rules.reg.speeds.iter().copied().filter(|s| *s >= speed - 1e-9 && *s <= cap + 1e-9).collect();
    if speeds.is_empty() {
        return Ok(json!({"error": "reconnect_error_no_speed", "params": {}}));
    }
    let kinds: Vec<Kind> = match v.get("forms").and_then(Json::as_array) {
        None => vec![Kind::Clothoid, Kind::Bloss, Kind::None],
        Some(list) => list
            .iter()
            .map(|k| k.as_str().and_then(Kind::parse).ok_or_else(|| bad("forms")))
            .collect::<Result<Vec<_>, String>>()?,
    };
    if kinds.is_empty() {
        return Err(bad("forms"));
    }
    let run = Run {
        rules,
        common,
        model,
        base,
        speeds,
        kinds,
        u_max,
        more_arcs,
    };
    let list = |k: &str| v.get(k).and_then(Json::as_array).cloned().ok_or_else(|| bad(k));
    match v.get("stage").and_then(Json::as_str) {
        Some("sample") => {
            let seed = v.get("seed").and_then(Json::as_u64).unwrap_or(1);
            let from = v.get("from").and_then(Json::as_u64).unwrap_or(0) as usize;
            let to = v.get("to").and_then(Json::as_u64).map_or(from + COUNT, |t| t as usize);
            Ok(run.sample(seed, from, to.max(from)))
        }
        Some("select") => Ok(run.select(&list("found")?, v.get("keep").and_then(Json::as_u64).map_or(KEEP, |k| k as usize))),
        Some("refine") => run.refine(&list("chosen")?),
        Some("pick") => run.pick(&list("refined")?),
        _ => Err(bad("variants.stage")),
    }
}

/// A genome fitted briefly: its cants as laid, the fit, how it fares, the speed it is credited with.
struct Brief {
    genome: Genome,
    fit: Fit,
    verdict: Verdict,
    speed: f64,
}

/// How a curve laid fares: kept or not (else why not), its deviation and how much of the tolerance it takes.
struct Verdict {
    kept: bool,
    why: Option<&'static str>,
    usage: f64,
    max: f64,
    rms: f64,
}

impl<'r, 'k> Run<'r, 'k> {
    /// The picks at `speed`: a neighbour faster than it goes at it.
    fn picks_at(&self, speed: f64) -> [Pick; 2] {
        self.common.picks.clone().map(|mut p| {
            if p.speed > speed {
                p.speed = speed;
            }
            p
        })
    }

    /// The search a genome lays: at its speed, every arc permitting it, the
    /// ranges narrowed to what does; None where nothing is left of one.
    fn search(&self, g: &Genome) -> Option<Search<'_, 'k>> {
        let speed = g.speed;
        let search = Search {
            rules: self.rules,
            picks: self.picks_at(speed),
            reference: &self.common.reference,
            speed,
            profile: Profile::Clothoid,
            model: self.model.clone(),
            tol: self.common.tolerance,
            l_min: self.rules.reg.min_length("circular_arc", speed, false).unwrap_or(0.0).max(self.common.l_min),
            clearance: self.common.clearance.as_ref(),
            ask: g.ask(&self.base),
            floor: true,
            adjust: None,
            outer: Default::default(),
        };
        let ask = search.narrowed()?;
        Some(Search { ask, ..search })
    }

    /// Variant `i` of `seed`: how many arcs (each run of arcs turning one way
    /// kept, ±2 in all), at each joint its form, between reverse arcs a
    /// straight or none, its speed and cants. None where it cannot be.
    fn genome(&self, rng: &mut Rng) -> Option<Genome> {
        let base = &self.base.arcs;
        let n0 = base.len();
        // The runs of arcs turning one way: each keeps at least one arc.
        let mut runs: Vec<Vec<usize>> = Vec::new();
        for (i, a) in base.iter().enumerate() {
            match runs.last_mut() {
                Some(r) if base[r[0]].sign == a.sign => r.push(i),
                _ => runs.push(vec![i]),
            }
        }
        let lo = runs.len().max(n0.saturating_sub(2)).max(1);
        let hi = if self.more_arcs { (n0 + 2).min(MAX_ARCS) } else { n0.min(MAX_ARCS) };
        if lo > hi {
            return None;
        }
        let n = lo + rng.below(hi - lo + 1);
        // The arcs shared out among the runs: one each, the rest as the old ones lie.
        let mut counts = vec![1usize; runs.len()];
        for _ in runs.len()..n {
            let pick = rng.below(n0);
            let r = runs.iter().position(|r| r.contains(&pick)).unwrap_or(0);
            counts[r] += 1;
        }
        let u_max = self.u_max;
        let mut arcs = Vec::with_capacity(n);
        for (run, &m) in runs.iter().zip(&counts) {
            let old = |i: usize| base[i].r0.unwrap_or((base[i].r_min * base[i].r_max).sqrt());
            let r_lo = run.iter().map(|&i| base[i].r_min.min(old(i))).fold(f64::INFINITY, f64::min);
            let r_hi = run.iter().map(|&i| base[i].r_max.max(old(i))).fold(0.0, f64::max);
            let length: f64 = run.iter().map(|&i| base[i].l0.unwrap_or(0.0)).sum();
            for k in 0..m {
                let i = run[k * run.len() / m];
                arcs.push(Arc {
                    sign: base[i].sign,
                    r_min: (r_lo * RANGE_BELOW).max(R_LOWEST).floor(),
                    r_max: (r_hi * RANGE_ABOVE).min(R_HIGHEST).ceil(),
                    cant: None,
                    r0: old(i),
                    l0: if length > 0.0 { length / m as f64 } else { 0.0 },
                });
            }
        }
        // A speed the arcs may reach at their widest with the most cant.
        let reach = arcs.iter().map(|a| self.rules.reg.speed(a.r_max, u_max, false)).fold(f64::INFINITY, f64::min);
        let speeds: Vec<f64> = self.speeds.iter().copied().filter(|v| *v <= reach + 1e-9).collect();
        if speeds.is_empty() {
            return None;
        }
        // Half the variants at the speed asked for (the closest curves lie there), the others the slower the
        // likelier: what a curve permits beyond its own is found after (`reach`).
        let speed = if rng.uniform() < 0.5 {
            speeds[0]
        } else {
            speeds[((rng.uniform().powi(2) * speeds.len() as f64) as usize).min(speeds.len() - 1)]
        };
        // The cants, one way for the whole variant: the model's; half the arcs
        // about the model's; each arc the least that permits the speed at its
        // old radius; or each run of arcs needing cant the most of their least
        // (one cant through a compound curve: its transitions then turn only).
        let least = |r: f64| -> f64 {
            (0..)
                .map(|k| f64::from(k) * CANT_STEP)
                .take_while(|u| *u <= u_max + 1e-9)
                .find(|u| self.rules.reg.speed(r, *u, false) >= speed - 1e-9)
                .unwrap_or(u_max)
        };
        // The least ones as they are, or up to 10 mm lower (the radii then a little wider) or higher.
        let lift = CANT_STEP * [0.0, 0.0, -1.0, -2.0, 1.0, 2.0][rng.below(6)];
        match rng.uniform() {
            w if w < 0.25 => {}
            w if w < 0.5 => {
                for a in &mut arcs {
                    if rng.uniform() < 0.5 {
                        let u = auto_cant(speed, a.r0, &self.model) + (rng.uniform() - 0.5) * CANT_SPREAD;
                        a.cant = Some(((u / CANT_STEP).round() * CANT_STEP).clamp(0.0, u_max));
                    }
                }
            }
            w if w < 0.65 => {
                for a in &mut arcs {
                    let u = least(a.r0);
                    a.cant = Some(if u > 0.0 { (u + lift).clamp(0.0, u_max) } else { 0.0 });
                }
            }
            _ => {
                let mins: Vec<f64> = arcs.iter().map(|a| least(a.r0)).collect();
                // Each run of arcs turning one way: from its first arc needing cant to its last one cant.
                let mut i = 0;
                while i < n {
                    let k = (i..n).find(|&k| arcs[k].sign != arcs[i].sign).unwrap_or(n);
                    let needing: Vec<usize> = (i..k).filter(|&m| mins[m] > 0.0).collect();
                    if let (Some(&f), Some(&l)) = (needing.first(), needing.last()) {
                        let u = (mins[f..=l].iter().copied().fold(0.0, f64::max) + lift).clamp(0.0, u_max);
                        for (m, a) in arcs.iter_mut().enumerate().take(k).skip(i) {
                            a.cant = Some(if (f..=l).contains(&m) { u } else { 0.0 });
                        }
                    } else {
                        for a in &mut arcs[i..k] {
                            a.cant = Some(0.0);
                        }
                    }
                    i = k;
                }
            }
        }
        let reverse = |j: usize| j > 0 && j < n && arcs[j - 1].sign != arcs[j].sign;
        // The cant each arc will have, and whether it changes at joint j.
        let cant_of = |a: &Arc| a.cant.unwrap_or_else(|| auto_cant(speed, a.r0, &self.model));
        let changes = |j: usize| {
            let before = if j == 0 { 0.0 } else { cant_of(&arcs[j - 1]) * arcs[j - 1].sign };
            let after = if j == n { 0.0 } else { cant_of(&arcs[j]) * arcs[j].sign };
            (before - after).abs() > 1e-6
        };
        // The joints' forms, one way for the whole variant: each drawn; all
        // one; or a Bloss curve where the cant changes, a clothoid elsewhere.
        let weight = |k: &Kind| if *k == Kind::None { 1.0 } else { 2.0 };
        let total: f64 = self.kinds.iter().map(weight).sum();
        let both = self.kinds.contains(&Kind::Clothoid) && self.kinds.contains(&Kind::Bloss);
        let one = self.kinds[rng.below(self.kinds.len())];
        let form_way = rng.below(if both { 3 } else { 2 });
        // The lengths, one way for the whole variant: each drawn, all at the Regel- or all at the Mindestlänge.
        let ramp_way = rng.below(3);
        let mut ramps = Vec::with_capacity(n + 1);
        let mut forms = Vec::with_capacity(n + 1);
        let mut gaps = Vec::with_capacity(n + 1);
        for j in 0..=n {
            let kind = match form_way {
                1 => one,
                2 if changes(j) => Kind::Bloss,
                2 => Kind::Clothoid,
                _ => {
                    let mut at = rng.uniform() * total;
                    *self
                        .kinds
                        .iter()
                        .find(|k| {
                            at -= weight(k);
                            at < 0.0
                        })
                        .unwrap_or(&self.kinds[0])
                }
            };
            ramps.push(match (kind, ramp_way) {
                (Kind::None, _) => Ramp::None,
                (_, 1) => Ramp::Regular,
                (_, 2) => Ramp::Minimum,
                _ if rng.uniform() < 0.5 => Ramp::Regular,
                _ => Ramp::Minimum,
            });
            forms.push(if kind == Kind::Bloss { Profile::Bloss } else { Profile::Clothoid });
            // Between reverse arcs no straight at times: two clothoids then a Gleisschere.
            gaps.push((reverse(j) && rng.uniform() < 0.4).then_some(0.0));
        }
        Some(Genome {
            speed,
            arcs,
            ramps,
            forms,
            gaps,
        })
    }

    /// Is the curve kept: within the tolerance, its arcs where they must be
    /// and long enough, each permitting its speed, the spacing kept, nothing
    /// the catalogue does not allow?
    fn verdict(&self, s: &Search, c: &Cand) -> Verdict {
        let usage = s.tol.usage(c.left, c.right);
        let why = if !s.tol.within(c.left, c.right) {
            Some("tolerance")
        } else if c.miss >= 1e-3 {
            Some("placed")
        } else if c.forbidden {
            Some("rules")
        } else if s.spacing(&c.laid.elements).is_some_and(|sp| sp.get("kept") != Some(&Json::Bool(true))) {
            Some("spacing")
        } else {
            None
        };
        Verdict {
            kept: why.is_none(),
            why,
            usage,
            max: c.left.max(c.right),
            rms: c.rms,
        }
    }

    /// The highest of the speeds up to the cap the curve laid permits as it
    /// lies — its arcs with their cants, the catalogue judging every element
    /// at that speed.
    fn reach(&self, s: &Search, c: &Cand) -> f64 {
        let fits = |v: f64| -> bool {
            let laid = &c.laid;
            let l_min = self.rules.reg.min_length("circular_arc", v, false).unwrap_or(0.0);
            if (0..laid.radii.len()).any(|i| self.rules.reg.speed(laid.radii[i], laid.cants[i], false) < v - 1e-9 || laid.arc_lengths[i] < l_min - 1e-6) {
                return false;
            }
            let picks = self.picks_at(v);
            let els: Vec<El> = laid
                .elements
                .iter()
                .cloned()
                .map(|mut e| {
                    e.speed = Some(match e.role {
                        Role::Dep => picks[0].speed,
                        Role::Arr => picks[1].speed,
                        _ => v,
                    });
                    e
                })
                .collect();
            !forbidden(self.rules, &picks, &els)
        };
        // The speeds above the one laid, taken as one that fits below one that does not.
        let above: Vec<f64> = self.speeds.iter().copied().filter(|v| *v > s.speed + 1e-9).collect();
        let (mut lo, mut hi) = (0usize, above.len());
        while lo < hi {
            let mid = (lo + hi) / 2;
            if fits(above[mid]) { lo = mid + 1 } else { hi = mid }
        }
        if lo == 0 { s.speed } else { above[lo - 1] }
    }

    /// The fit's variables as the search takes them (Held::Nothing): radii, shape, roots.
    fn encode(s: &Search, fit: &Fit) -> Vec<f64> {
        let mut x: Vec<f64> = s
            .ask
            .arcs
            .iter()
            .zip(&fit.radii)
            .filter(|(a, _)| a.r_max - a.r_min >= 1e-9)
            .map(|(a, r)| Search::encode_radius(a, *r))
            .collect();
        x.extend(&fit.shape);
        x.extend(&fit.roots);
        x
    }

    /// How many variables the search has (Held::Nothing).
    fn dims(s: &Search) -> usize {
        let free = s.ask.arcs.iter().filter(|a| a.r_max - a.r_min >= 1e-9).count();
        free + s.ask.arcs.len() - 1 + s.ramped().len()
    }

    /// The fit the search's variables (Held::Nothing) stand for.
    fn decode(s: &Search, x: &[f64]) -> Fit {
        let (radii, shape, ramps) = s.decode(x, Held::Nothing);
        let k = x.len() - s.ramped().len();
        let roots = match ramps {
            Ramps::Stretch(_) => x[k..].to_vec(),
            Ramps::Fixed(_) => Vec::new(),
        };
        Fit { radii, shape, roots }
    }

    /// The curve a fit lays, measured at `level`.
    fn laid(s: &Search, lines: &Lines, fit: &Fit, level: Level) -> Option<Cand> {
        let ramps = Ramps::Stretch(s.stretches(&fit.roots));
        s.candidate(lines, &fit.radii, &fit.shape, &ramps, level)
    }

    /// A start near the old curve, shaken — the radii and the shape, and the
    /// roots of the pieces' stretches, which the variant then keeps.
    fn start(s: &Search, lines: &Lines, rng: &mut Rng) -> (Vec<f64>, Vec<f64>) {
        let (x, roots) = s.starts(lines).into_iter().next().unwrap_or_default();
        let x = x.iter().map(|v| v + (rng.uniform() - 0.5) * 1.5).collect();
        let roots = roots.iter().map(|r| (r + rng.uniform() * 0.5).max(0.0)).collect();
        (x, roots)
    }

    /// A genome fitted briefly — the radii and the shape, the pieces' stretches as drawn — and judged; its
    /// cants as laid written into it, and where it is kept the highest speed its curve permits. None where it
    /// cannot be laid.
    fn brief(&self, g: &Genome, rng: &mut Rng) -> Option<Brief> {
        let s = self.search(g)?;
        let lines = s.lines()?;
        let (x0, roots) = Self::start(&s, &lines, rng);
        let held = Held::Stretches(&roots);
        let (_, x) = s.search_with(&lines, &[x0], held, Level::Sketch, &|c: &Cand| c.rms, SAMPLE_EVALS)?;
        let (radii, shape, _) = s.decode(&x, held);
        let fit = Fit { radii, shape, roots };
        let c = Self::laid(&s, &lines, &fit, Level::Fine)?;
        let verdict = self.verdict(&s, &c);
        let speed = if verdict.kept { self.reach(&s, &c) } else { g.speed };
        // The cants as laid: what the speed reached was judged with.
        let mut g = g.clone();
        for (a, u) in g.arcs.iter_mut().zip(&c.laid.cants) {
            a.cant = Some(*u);
        }
        Some(Brief {
            genome: g,
            fit,
            verdict,
            speed,
        })
    }

    fn sample(&self, seed: u64, from: usize, to: usize) -> Json {
        let mut found = Vec::new();
        let mut near = Vec::new();
        let mut laid = 0;
        let mut rejected = serde_json::Map::new();
        for i in from..to {
            let mut rng = Rng::new(seed.wrapping_mul(0x0100_0000_01B3) ^ (i as u64).wrapping_mul(0x9E37_79B9));
            let Some(g) = self.genome(&mut rng) else { continue };
            let Some(b) = self.brief(&g, &mut rng) else { continue };
            laid += 1;
            let v = &b.verdict;
            let entry = |kept: bool| {
                json!({
                    "i": i, "genome": b.genome.to_json(), "fit": b.fit.to_json(), "speed": b.speed, "kept": kept,
                    "usage": round_to(v.usage, 4), "max": round_to(v.max, 4), "rms": round_to(v.rms, 4),
                })
            };
            match v.why {
                None => found.push(entry(true)),
                Some(why) => {
                    let n = rejected.get(why).and_then(Json::as_u64).unwrap_or(0);
                    rejected.insert(why.into(), json!(n + 1));
                    // Beyond the tolerance alone, not by far: refining may bring it within.
                    if why == "tolerance" && v.usage <= NEAR {
                        near.push(entry(false));
                    }
                }
            }
        }
        let kept = found.len();
        found.extend(near);
        json!({"found": found, "tried": to - from, "laid": laid, "kept": kept, "rejected": rejected})
    }

    /// The genome changed in one thing: at a joint the other form, the other shortest length, or a transition
    /// where there was none and none where there was one; the cants all 5 mm higher or lower; or an arc the
    /// cant of its neighbour. None where the change drawn changes nothing.
    fn mutate(&self, g: &Genome, rng: &mut Rng) -> Option<Genome> {
        let mut m = g.clone();
        let n = m.arcs.len();
        let u_max = self.u_max;
        let j = rng.below(n + 1);
        match rng.below(5) {
            0 if m.ramps[j] != Ramp::None && self.kinds.contains(&Kind::Clothoid) && self.kinds.contains(&Kind::Bloss) => {
                m.forms[j] = if m.forms[j] == Profile::Bloss { Profile::Clothoid } else { Profile::Bloss };
            }
            1 if m.ramps[j] != Ramp::None => {
                m.ramps[j] = if m.ramps[j] == Ramp::Regular { Ramp::Minimum } else { Ramp::Regular };
            }
            2 => {
                let d = if rng.uniform() < 0.5 { -CANT_STEP } else { CANT_STEP };
                for a in &mut m.arcs {
                    a.cant = a.cant.map(|u| if u > 0.0 { (u + d).clamp(0.0, u_max) } else { u });
                }
            }
            3 if n > 1 => {
                let i = rng.below(n);
                let k = if i == 0 || (i + 1 < n && rng.uniform() < 0.5) { i + 1 } else { i - 1 };
                m.arcs[i].cant = m.arcs[k].cant;
            }
            4 if self.kinds.contains(&Kind::None) && m.gaps[j].is_none() => {
                m.ramps[j] = if m.ramps[j] == Ramp::None { Ramp::Minimum } else { Ramp::None };
                if m.ramps[j] == Ramp::None {
                    m.forms[j] = Profile::Clothoid;
                }
            }
            _ => return None,
        }
        (m != *g).then_some(m)
    }

    /// A chosen for its closeness brought closer: [`IMPROVE`] changes tried one after the other, each fitted
    /// briefly, each that lies closer (within the tolerance or beyond it alone) at `speed` at least taken on.
    fn improve(&self, mut best: Brief, speed: f64, rng: &mut Rng) -> Brief {
        for _ in 0..IMPROVE {
            let Some(g) = self.mutate(&best.genome, rng) else { continue };
            let Some(b) = self.brief(&g, rng) else { continue };
            let usable = matches!(b.verdict.why, None | Some("tolerance"));
            if usable && b.verdict.usage < best.verdict.usage && b.speed >= speed - 1e-9 {
                best = b;
            }
        }
        best
    }

    fn select(&self, found: &[Json], keep: usize) -> Json {
        let f = |e: &Json, k: &str| e.get(k).and_then(Json::as_f64).unwrap_or(f64::NAN);
        // The fastest of those kept; the closest of all, those just beyond the tolerance too.
        let mut by_speed: Vec<&Json> = found.iter().filter(|e| e.get("kept") != Some(&Json::Bool(false))).collect();
        by_speed.sort_by(|a, b| f(b, "speed").total_cmp(&f(a, "speed")).then(f(a, "usage").total_cmp(&f(b, "usage"))));
        let mut by_usage: Vec<&Json> = found.iter().collect();
        by_usage.sort_by(|a, b| f(a, "usage").total_cmp(&f(b, "usage")).then(f(b, "speed").total_cmp(&f(a, "speed"))));
        let mut chosen: Vec<Json> = Vec::new();
        for (list, role) in [(by_speed, "speed"), (by_usage, "deviation")] {
            for e in list.into_iter().take(keep) {
                if let Some(c) = chosen.iter_mut().find(|c| c["i"] == e["i"]) {
                    c["role"] = json!("both");
                    continue;
                }
                let mut e = e.clone();
                e["role"] = json!(role);
                chosen.push(e);
            }
        }
        json!({"chosen": chosen})
    }

    /// Each chosen refined: at the speed it reached with its cants as laid,
    /// twice shaken, with the cants the model proposes there, and one speed
    /// higher; the best of them — the fastest for one chosen for its speed,
    /// else the closest — finished.
    fn refine(&self, chosen: &[Json]) -> Result<Json, String> {
        let mut refined = Vec::new();
        for e in chosen {
            let g0 = Genome::from_json(&e["genome"])?;
            let fit0 = Fit::from_json(&e["fit"])?;
            let reached = e.get("speed").and_then(Json::as_f64).unwrap_or(g0.speed);
            let i = e.get("i").and_then(Json::as_u64).unwrap_or(0);
            let role = e.get("role").and_then(Json::as_str);
            let fast = role != Some("deviation");
            let mut rng = Rng::new(i.wrapping_mul(0x5851_F42D_4C95_7F2D) ^ 0x14057B7EF767814F);
            // One chosen for its closeness first brought closer — one chosen for its speed too not slower.
            // As chosen, at the speed it reached: refined as well where it was changed.
            let mut first = g0.clone();
            first.speed = reached;
            let first = (first, fit0.clone());
            let (g0, fit0, reached) = if role == Some("speed") {
                (g0, fit0, reached)
            } else {
                let kept = e.get("kept") != Some(&Json::Bool(false));
                let num = |k: &str| e.get(k).and_then(Json::as_f64).unwrap_or(f64::INFINITY);
                let base = Brief {
                    genome: g0,
                    fit: fit0,
                    verdict: Verdict {
                        kept,
                        why: (!kept).then_some("tolerance"),
                        usage: num("usage"),
                        max: num("max"),
                        rms: num("rms"),
                    },
                    speed: reached,
                };
                let b = self.improve(base, if fast { reached } else { 0.0 }, &mut rng);
                (b.genome, b.fit, b.speed)
            };
            let next = self.speeds.iter().copied().find(|v| *v > reached + 1e-9);
            let auto = |v: f64| {
                let mut g = g0.clone();
                g.speed = v;
                for a in &mut g.arcs {
                    a.cant = None;
                }
                g
            };
            let mut at_reached = g0.clone();
            at_reached.speed = reached;
            // The cants lowered alike by 5 and by 10 mm where the arcs at their widest still permit the speed:
            // shorter ramps, the radii a little wider; where they do not, shaken instead.
            let lowered = |d: f64| -> (Genome, f64) {
                let ok = g0.arcs.iter().all(|a| match a.cant {
                    Some(u) if u > 0.0 => u - d >= 0.0 && self.rules.reg.speed(a.r_max, u - d, false) >= reached - 1e-9,
                    _ => true,
                });
                if !ok {
                    return (at_reached.clone(), d / (2.0 * CANT_STEP));
                }
                let mut g = at_reached.clone();
                for a in &mut g.arcs {
                    a.cant = a.cant.map(|u| if u > 0.0 { u - d } else { u });
                }
                (g, 0.0)
            };
            let changed = first.0 != at_reached;
            let mut subs: Vec<(Genome, f64)> = vec![(at_reached.clone(), 0.0), lowered(CANT_STEP), lowered(2.0 * CANT_STEP), (auto(reached), 0.0)];
            if let Some(v) = next {
                subs.push((auto(v), 0.0));
            }
            subs.truncate(SUBS);
            let mut subs: Vec<(Genome, f64, &Fit)> = subs.into_iter().map(|(g, spread)| (g, spread, &fit0)).collect();
            if changed {
                subs.push((first.0.clone(), 0.0, &first.1));
            }
            // Each sub-variant fitted, then measured: (speed, usage, genome, variables).
            let mut tried: Vec<(f64, f64, Genome, Vec<f64>)> = Vec::new();
            for (g, spread, fit) in subs {
                let Some(s) = self.search(&g) else { continue };
                let Some(lines) = s.lines() else { continue };
                let mut x0 = Self::encode(&s, fit);
                if x0.len() != Self::dims(&s) {
                    continue;
                }
                for v in x0.iter_mut() {
                    *v += spread * (rng.uniform() - 0.5);
                }
                // Least squares first (smooth, it finds the shape), then the largest deviation.
                let rms = |c: &Cand| c.rms;
                let max = |c: &Cand| s.tol.usage(c.left, c.right) * s.tol.largest() + 0.1 * c.rms;
                let Some((_, x)) = s.search_with(&lines, &[x0], Held::Nothing, Level::Sketch, &rms, REFINE_EVALS) else {
                    continue;
                };
                let Some((_, x)) = s.search_with(&lines, &[x], Held::Nothing, Level::Sketch, &max, REFINE_EVALS) else {
                    continue;
                };
                let Some(c) = Self::laid(&s, &lines, &Self::decode(&s, &x), Level::Fine) else {
                    continue;
                };
                let v = self.verdict(&s, &c);
                if v.kept {
                    tried.push((g.speed, v.usage, g, x));
                }
            }
            tried.sort_by(|a, b| {
                if fast {
                    b.0.total_cmp(&a.0).then(a.1.total_cmp(&b.1))
                } else {
                    a.1.total_cmp(&b.1).then(b.0.total_cmp(&a.0))
                }
            });
            // The best finished that is still kept once finished.
            for (_, _, g, x) in tried.into_iter().take(2) {
                let Some(s) = self.search(&g) else { continue };
                let Some(lines) = s.lines() else { continue };
                let fit = Self::decode(&s, &x);
                let k = x.len() - fit.roots.len();
                let Some(c) = s.polish_with(&lines, x[..k].to_vec(), &fit.roots, POLISH_EVALS) else {
                    continue;
                };
                let v = self.verdict(&s, &c);
                if !v.kept {
                    continue;
                }
                refined.push(json!({
                    "i": i, "role": e["role"], "genome": g.to_json(),
                    "radii": c.laid.radii, "lengths": c.laid.ramps, "shape": s.shape_of(&c.laid),
                    "speed": g.speed, "usage": round_to(v.usage, 4), "max": round_to(v.max, 4), "rms": round_to(v.rms, 4),
                }));
                break;
            }
        }
        Ok(json!({"refined": refined}))
    }

    /// Of the refined, the fastest, the closest and the best compromise (of
    /// the Pareto front between speed and deviation the one furthest on
    /// both, the two scaled to what the front spans), laid again and answered.
    fn pick(&self, refined: &[Json]) -> Result<Json, String> {
        let f = |e: &Json, k: &str| e.get(k).and_then(Json::as_f64).unwrap_or(f64::NAN);
        let all: Vec<&Json> = refined.iter().filter(|e| f(e, "speed").is_finite() && f(e, "usage").is_finite()).collect();
        if all.is_empty() {
            return Ok(json!({"error": "reconnect_variants_none", "params": {}}));
        }
        let fastest = *all
            .iter()
            .max_by(|a, b| f(a, "speed").total_cmp(&f(b, "speed")).then(f(b, "usage").total_cmp(&f(a, "usage"))))
            .unwrap();
        let closest = *all
            .iter()
            .min_by(|a, b| f(a, "usage").total_cmp(&f(b, "usage")).then(f(b, "speed").total_cmp(&f(a, "speed"))))
            .unwrap();
        let dominated = |e: &Json| {
            all.iter()
                .any(|o| f(o, "speed") >= f(e, "speed") && f(o, "usage") <= f(e, "usage") && (f(o, "speed") > f(e, "speed") || f(o, "usage") < f(e, "usage")))
        };
        let front: Vec<&Json> = all.iter().copied().filter(|e| !dominated(e)).collect();
        let (v0, v1) = (f(closest, "speed"), f(fastest, "speed"));
        let (u0, u1) = (f(closest, "usage"), f(fastest, "usage"));
        let score = |e: &Json| {
            let sv = if v1 - v0 > 1e-9 { (f(e, "speed") - v0) / (v1 - v0) } else { 1.0 };
            let su = if u1 - u0 > 1e-9 { (u1 - f(e, "usage")) / (u1 - u0) } else { 1.0 };
            sv.min(su) + 0.01 * (sv + su)
        };
        let same = |a: &Json, b: &Json| a["genome"] == b["genome"] && a["radii"] == b["radii"] && a["lengths"] == b["lengths"];
        let balanced = front
            .iter()
            .copied()
            .filter(|e| !same(e, fastest) && !same(e, closest))
            .max_by(|a, b| score(a).total_cmp(&score(b)));
        let mut picked: Vec<(&Json, &str)> = vec![(fastest, "fastest")];
        if !same(closest, fastest) {
            picked.push((closest, "closest"));
        }
        if let Some(b) = balanced {
            picked.push((b, "balanced"));
        }
        let mut solutions = Vec::new();
        for (e, role) in picked {
            let g = Genome::from_json(&e["genome"])?;
            let nums = |k: &str| -> Vec<f64> { e[k].as_array().map(|a| a.iter().filter_map(Json::as_f64).collect()).unwrap_or_default() };
            let (radii, lengths, shape) = (nums("radii"), nums("lengths"), nums("shape"));
            let Some(s) = self.search(&g) else { continue };
            let Some(lines) = s.lines() else { continue };
            let Some(c) = s.candidate(&lines, &radii, &shape, &Ramps::Fixed(lengths), Level::Fine) else {
                continue;
            };
            let answer = s.answer_with(c);
            let Some(sol) = answer["solutions"].get(0).cloned() else { continue };
            let mut sol = sol;
            sol["reconnect"]["speed"] = json!(g.speed);
            sol["reconnect"]["role"] = json!(role);
            sol["reconnect"]["variantNo"] = e["i"].clone();
            solutions.push(sol);
        }
        if solutions.is_empty() {
            return Ok(json!({"error": "reconnect_variants_none", "params": {}}));
        }
        Ok(json!({"solutions": solutions, "tolerance": self.common.tolerance.largest()}))
    }
}
