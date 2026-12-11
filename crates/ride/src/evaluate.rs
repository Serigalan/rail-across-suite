// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The figures along a way and where they pass their limits (`evaluateRide`).
//!
//! The speeds come from the running time simulation, handed in as the speed
//! of the train's head over the way for three trains: a passenger train for
//! the coach, the fastest and the slowest freight train for the wagon. A
//! vehicle somewhere in a train meets at a station every speed the train has
//! while it passes there — its head from that station to a train's length
//! beyond. The figures are read with the highest of them, the cant excess of
//! the slow freight train with the lowest: either way on the safe side,
//! wherever in the train the vehicle runs. Where no speed is handed in, the
//! design speed stands in for it.
//!
//! The coach (reference vehicle, its bogies' pivots L apart, centre of
//! gravity h above the rail):
//!
//!   lateral acceleration   a_q = v² κ cos φ − g sin φ           at the rail
//!   step of it             Σ|Δa_q| within the time t_s the body needs to
//!                          follow (over v · t_s): a curvature step, or a
//!                          transition too short to be one
//!   jerk                   in the body over the pivots, from its bogies'
//!                          guidance and its suspension (dynamics.rs)
//!   roll rate              φ̇   = v · φ′
//!   roll acceleration      h · ψ̈, the body's from the track's roll, from its
//!                          suspension (what the lateral acceleration rolls
//!                          it the jerk reads)
//!   roll angle             φ   = asin(u / s)
//!
//! What changes quickly is read in the body, not over a length of track: a
//! step of curvature, a kink of the cant ramp reach a passenger as fast as
//! the bogies' guidance and the body's springs and dampers let them,
//! whatever the speed (Kall 1939).
//! Read over a fixed length of the coach, v · Σ|Δa_q| / L or h v² Σ|Δφ′| / L,
//! they would grow with the speed, and the curves without transition at high
//! speed would need far larger radii than any rulebook asks. The coach's
//! length enters only where it is one: the body is led at its two pivots, so
//! a step reaches it at the front and L / v later at the rear. Over a pivot,
//! where Kall reads it, the jerk grows with the step alone: 3.0 m/s³ hold a
//! rulebook's radii without transition (2.94 at most, at 100 km/h); above
//! 100 km/h they let steps through that the rulebook, reading the jerk over
//! the coach's length, does not. With the suspension too the lateral force
//! per axle at the bogie putting in more (the quasi-static force at the
//! lateral acceleration's limit and 30 % for the swing) and the springs'
//! lateral travel. Where the coach meets a switch — from its front bogie's
//! reaching one to a second after its rear bogie has left it — the step and
//! the jerk have limits of their own, as a rulebook allows more there: the
//! turnouts' usual speeds step by about 0.65 m/s² (`switchZones`). The wagon: the twist of the track
//! over its wheelbase and its pivots, the lateral acceleration of the
//! slowest freight train towards the inside (cant excess) and of the fastest
//! towards the outside — outwards meaning away from the curve's centre —,
//! and its lateral force loaded. Where an element states no design speed,
//! nothing that needs one is read.

use rail_across_js::number;
use serde_json::{Map, Value, json};

use crate::dynamics::{CoachModel, Response, WagonModel, coach, wagon};
use crate::line::Line;
use crate::settings::Settings;

const G: f64 = 9.81;

/// A train's run: its head's speed [m/s] at positions along the way [m], and its length [m].
#[derive(Clone, Debug, Default)]
pub struct Profile {
    pub positions: Vec<f64>,
    pub speeds: Vec<f64>,
    pub train_length: f64,
}

impl Profile {
    pub fn from_json(v: Option<&Value>) -> Option<Profile> {
        let v = v?;
        let nums = |k: &str| -> Vec<f64> {
            v.get(k)
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_f64).collect())
                .unwrap_or_default()
        };
        let (positions, speeds) = (nums("positions"), nums("speeds"));
        if positions.len() < 2 || positions.len() != speeds.len() {
            return None;
        }
        let train_length = v.get("trainLength").and_then(Value::as_f64).unwrap_or(0.0).max(0.0);
        Some(Profile {
            positions,
            speeds,
            train_length,
        })
    }

    fn at(&self, x: f64) -> f64 {
        let p = &self.positions;
        let n = p.len();
        if x <= p[0] {
            return self.speeds[0];
        }
        if x >= p[n - 1] {
            return self.speeds[n - 1];
        }
        let i = p.partition_point(|q| *q <= x).max(1);
        let (a, b) = (p[i - 1], p[i]);
        if b <= a {
            return self.speeds[i];
        }
        self.speeds[i - 1] + (self.speeds[i] - self.speeds[i - 1]) * (x - a) / (b - a)
    }
}

/// The three runs a way is read with.
#[derive(Clone, Debug, Default)]
pub struct Profiles {
    pub coach: Option<Profile>,
    pub fast: Option<Profile>,
    pub slow: Option<Profile>,
}

impl Profiles {
    pub fn from_json(v: &Value) -> Profiles {
        Profiles {
            coach: Profile::from_json(v.get("coach")),
            fast: Profile::from_json(v.get("fast")),
            slow: Profile::from_json(v.get("slow")),
        }
    }
}

/// The criteria, in the order they are listed: id, whose (coach / wagon), unit.
pub const CRITERIA: [(&str, &str, &str); 12] = [
    ("lateral", "coach", "m/s²"),
    ("step", "coach", "m/s²"),
    ("jerk", "coach", "m/s³"),
    ("rollRate", "coach", "°/s"),
    ("rollAcceleration", "coach", "m/s²"),
    ("rollAngle", "coach", "°"),
    ("force", "coach", "kN"),
    ("travel", "coach", "mm"),
    ("twist", "wagon", "mm/m"),
    ("excess", "wagon", "m/s²"),
    ("freightLateral", "wagon", "m/s²"),
    ("freightForce", "wagon", "kN"),
];

/// A running sum over the stations `xs` read between them: `cum[i]` at `xs[i]`.
struct Running<'a> {
    xs: &'a [f64],
    cum: Vec<f64>,
    /// the slope beyond the ends (an integral runs on, a total change stays)
    lead: f64,
    tail: f64,
}

impl Running<'_> {
    fn at(&self, x: f64) -> f64 {
        let n = self.xs.len();
        if n == 0 {
            return 0.0;
        }
        if x <= self.xs[0] {
            return self.cum[0] + self.lead * (x - self.xs[0]);
        }
        if x >= self.xs[n - 1] {
            return self.cum[n - 1] + self.tail * (x - self.xs[n - 1]);
        }
        let i = self.xs.partition_point(|q| *q <= x).max(1);
        let (a, b) = (self.xs[i - 1], self.xs[i]);
        if b <= a {
            return self.cum[i];
        }
        self.cum[i - 1] + (self.cum[i] - self.cum[i - 1]) * (x - a) / (b - a)
    }
    fn window(&self, x: f64, half: f64) -> f64 {
        self.at(x + half) - self.at(x - half)
    }
}

/// The highest (`max`) or lowest value of `v` over each index and the `w` after it.
fn sliding(v: &[f64], w: usize, max: bool) -> Vec<f64> {
    let n = v.len();
    let mut out = vec![0.0; n];
    let mut dq: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
    let better = |a: f64, b: f64| if max { a >= b } else { a <= b };
    for i in (0..n).rev() {
        while let Some(&b) = dq.back() {
            if better(v[i], v[b]) {
                dq.pop_back();
            } else {
                break;
            }
        }
        dq.push_back(i);
        while let Some(&f) = dq.front() {
            if f > i + w {
                dq.pop_front();
            } else {
                break;
            }
        }
        out[i] = v[*dq.front().expect("the window holds its own index")];
    }
    out
}

fn sign(x: f64) -> f64 {
    if x > 1e-12 {
        1.0
    } else if x < -1e-12 {
        -1.0
    } else {
        0.0
    }
}

/// A stretch where a criterion passes its limit.
struct Finding {
    criterion: &'static str,
    from: f64,
    to: f64,
    at: f64,
    value: f64,
    /// the limit where it passes it most
    limit: f64,
}

/// How long after a step the body still swings with it [s]: what follows a
/// switch within that is the switch's.
const SETTLE: f64 = 1.0;

/// The figures of one way.
pub struct Evaluation {
    pub json: Value,
}

/// Reads the way `line` with the speeds `profiles` and the settings `s`;
/// `series` also gives the curves for the diagrams, at most 3000 points of each.
// The figures are columns over the same stations: one index reads all of them.
#[allow(clippy::needless_range_loop)]
pub fn evaluate(line: &Line, profiles: &Profiles, s: &Settings, series: bool) -> Evaluation {
    let len = line.length;
    let step = s.step;
    let n = ((len / step).ceil() as usize).max(1) + 1;
    let xs: Vec<f64> = (0..n).map(|i| (i as f64 * step).min(len)).collect();
    let lim = &s.limits;
    let (c, w) = (&s.coach, &s.wagon);

    // ── The speeds ───────────────────────────────────────────────────────
    let states: Vec<_> = xs.iter().map(|&x| line.state(x, 1)).collect();
    let design: Vec<Option<f64>> = states.iter().map(|st| st.speed).collect();
    let valid: Vec<bool> = design.iter().map(Option::is_some).collect();
    let design_ms: Vec<f64> = design.iter().map(|d| d.unwrap_or(0.0) / 3.6).collect();
    let head = |p: &Option<Profile>, fallback: &dyn Fn(f64) -> f64| -> (Vec<f64>, f64) {
        match p {
            Some(p) => (xs.iter().map(|&x| p.at(x)).collect(), p.train_length),
            None => (design_ms.iter().map(|&d| fallback(d)).collect(), 0.0),
        }
    };
    let cap = w.max_speed / 3.6;
    let (slow_share, slow_min) = (w.slow_share, w.slow_min / 3.6);
    let (h_coach, l_coach) = head(&profiles.coach, &|d| d);
    let (h_fast, l_fast) = head(&profiles.fast, &|d| d.min(cap));
    let (h_slow, l_slow) = head(&profiles.slow, &|d| d.min((d * slow_share).max(slow_min)));
    let window = |l: f64| (l / step).ceil() as usize;
    let v_coach = sliding(&h_coach, window(l_coach), true);
    let v_fast = sliding(&h_fast, window(l_fast), true);
    let v_slow = sliding(&h_slow, window(l_slow), false);
    let speed_at = |v: &[f64], x: f64| -> f64 {
        let i = ((x / step).floor() as usize).min(n - 1);
        let j = (i + 1).min(n - 1);
        if j == i || xs[j] <= xs[i] {
            return v[i];
        }
        v[i] + (v[j] - v[i]) * (x - xs[i]) / (xs[j] - xs[i])
    };

    // ── The coach, rigid: pointwise, and the step within the body's time ─
    let a_of = |k: f64, phi: f64, v: f64| v * v * k * phi.cos() - G * phi.sin();
    // the stations read finely, both sides of every joint
    let mut fine: Vec<(f64, i8)> = xs.iter().map(|&x| (x, 1)).collect();
    for j in line.joints() {
        fine.push((j, -1));
        fine.push((j, 1));
    }
    fine.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    fine.dedup_by(|a, b| (a.0 - b.0).abs() < 1e-9 && a.1 == b.1);
    let fx: Vec<f64> = fine.iter().map(|f| f.0).collect();
    let mut cum_a = vec![0.0; fine.len()];
    let mut prev: Option<f64> = None;
    for (i, &(x, side)) in fine.iter().enumerate() {
        let st = line.state(x, side);
        let a = a_of(st.k, st.phi, speed_at(&v_coach, x));
        if let Some(pa) = prev {
            cum_a[i] = cum_a[i - 1] + (a - pa).abs();
        }
        prev = Some(a);
    }
    let tv_a = Running {
        xs: &fx,
        cum: cum_a,
        lead: 0.0,
        tail: 0.0,
    };

    let a_coach: Vec<f64> = states.iter().zip(&v_coach).map(|(st, &v)| a_of(st.k, st.phi, v)).collect();
    // the step: every change of a_q within the time the body needs to follow it
    let step_acc: Vec<f64> = xs
        .iter()
        .zip(&v_coach)
        .map(|(&x, &v)| tv_a.window(x, (v * c.step_time).max(2.0 * step) / 2.0))
        .collect();
    let rate: Vec<f64> = xs
        .iter()
        .zip(&v_coach)
        .map(|(&x, &v)| {
            let (l, r) = (line.state(x, -1).dphi, line.state(x, 1).dphi);
            let d = if l.abs() > r.abs() { l } else { r };
            (v * d).to_degrees()
        })
        .collect();
    let angle: Vec<f64> = states.iter().map(|st| st.phi.to_degrees()).collect();

    // ── The wagon: twist, slow and fast freight trains ───────────────────
    let twist = |base: f64| -> Vec<f64> { xs.iter().map(|&x| (line.cant(x + base / 2.0) - line.cant(x - base / 2.0)) / base).collect() };
    let twist_wb = twist(w.wheelbase);
    let twist_pv = twist(w.pivots);
    let outward: Vec<f64> = states.iter().map(|st| if sign(st.k) != 0.0 { sign(st.k) } else { sign(st.u) }).collect();
    let a_fast: Vec<f64> = states
        .iter()
        .zip(&v_fast)
        .zip(&outward)
        .map(|((st, &v), &o)| o * a_of(st.k, st.phi, v))
        .collect();
    let a_slow: Vec<f64> = states
        .iter()
        .zip(&v_slow)
        .zip(&outward)
        .map(|((st, &v), &o)| o * a_of(st.k, st.phi, v))
        .collect();

    // ── The suspensions ──────────────────────────────────────────────────
    // the inputs at a vehicle's two bogies, `pivots` apart, front and rear:
    // the lateral acceleration there — a step reaches each bogie as a step —
    // and the roll acceleration, each bogie rolling with the mean of its
    // wheelsets, so a kink of the ramp turns it over its `wheelbase`
    let inputs = |v: &[f64], pivots: f64, wheelbase: f64| -> (Vec<[f64; 4]>, Vec<f64>) {
        let (hp, hw) = (pivots / 2.0, wheelbase / 2.0);
        let at = |x: f64, v: f64| {
            let st = line.state(x, 1);
            a_of(st.k, st.phi, v)
        };
        let turn = |x: f64| (line.state(x + hw, 1).dphi - line.state(x - hw, 1).dphi) / wheelbase;
        let u: Vec<[f64; 4]> = xs
            .iter()
            .zip(v)
            .map(|(&x, &v)| [at(x + hp, v), at(x - hp, v), v * v * turn(x + hp), v * v * turn(x - hp)])
            .collect();
        let dt: Vec<f64> = (0..n).map(|i| if i + 1 < n { (xs[i + 1] - xs[i]) / v[i].max(1.0) } else { 0.0 }).collect();
        (u, dt)
    };
    let mean = |u: &[[f64; 4]]| -> Vec<[f64; 2]> { u.iter().map(|q| [(q[0] + q[1]) / 2.0, (q[2] + q[3]) / 2.0]).collect() };
    let cm = CoachModel {
        body: c.body_mass * 1000.0,
        bogies: c.bogie_mass * 1000.0,
        h_body: c.cog_height,
        h_bogies: c.bogie_height,
        h_springs: c.spring_height,
        inertia: c.body_mass * 1000.0 * c.gyration * c.gyration,
        yaw_inertia: c.body_mass * 1000.0 * c.yaw_gyration * c.yaw_gyration,
        pivots: c.pivots,
        k_y: c.lateral_stiffness * 1000.0,
        k_phi: c.roll_stiffness * 1000.0,
        c_y: c.lateral_damping * 1000.0,
        c_phi: c.roll_damping * 1000.0,
        k_g: c.guidance_stiffness * 1000.0,
        c_g: c.guidance_damping * 1000.0,
    };
    let (cu, cdt) = inputs(&v_coach, c.pivots, c.wheelbase);
    let coach_r = coach(&cm, &cu, &cdt);
    // the suspension is linear: what the track's roll alone does to the body
    // is its roll acceleration; what the lateral acceleration rolls it the jerk reads
    let roll_only: Vec<[f64; 4]> = cu.iter().map(|q| [0.0, 0.0, q[2], q[3]]).collect();
    let roll_r = coach(&cm, &roll_only, &cdt);
    let wm = WagonModel {
        mass: w.loaded_mass * 1000.0,
        h: w.loaded_cog,
        h_pole: w.roll_pole,
        gyration: w.gyration,
        frequency: w.roll_frequency,
        damping: w.roll_damping,
    };
    let (fu, fdt) = inputs(&v_fast, w.pivots, w.wheelbase);
    let fast_r = wagon(&wm, &mean(&fu), &fdt);
    let (su, sdt) = inputs(&v_slow, w.pivots, w.wheelbase);
    let slow_r = wagon(&wm, &mean(&su), &sdt);
    // the coach's force is its bogie's that puts in more, shared by its axles
    let axles_c = (c.axles / 2.0).max(1.0);
    let axles_w = w.axles.max(1.0);
    let per_axle = |r: &[Response], axles: f64| -> Vec<f64> { r.iter().map(|x| x.force / 1000.0 / axles).collect() };
    let force_c = per_axle(&coach_r, axles_c);
    let force_fast = per_axle(&fast_r, axles_w);
    let force_slow = per_axle(&slow_r, axles_w);
    let force_lim_c = lim.force;
    let force_lim_w = lim.freight_force;

    // ── The switches' stretches ──────────────────────────────────────────
    // where the coach meets a switch: from when its front bogie and the step
    // window reach one to when its rear bogie has left it and the body has
    // settled; there the step and the jerk are held to the switches' limits
    let stretches = line.switch_stretches();
    let in_switch: Vec<bool> = (0..n)
        .map(|i| {
            let (x, v) = (xs[i], v_coach[i]);
            let before = c.pivots / 2.0 + v * c.step_time / 2.0;
            let after = c.pivots / 2.0 + v * SETTLE;
            stretches.iter().any(|&(a, b)| x >= a - before && x <= b + after)
        })
        .collect();
    let mut zones: Vec<(f64, f64)> = Vec::new();
    for i in 0..n {
        if !in_switch[i] {
            continue;
        }
        match zones.last_mut() {
            Some(z) if i > 0 && in_switch[i - 1] => z.1 = xs[i],
            _ => zones.push((xs[i], xs[i])),
        }
    }

    // ── Against the limits ───────────────────────────────────────────────
    let metric = |id: &str, i: usize| -> (f64, f64, bool) {
        match id {
            "lateral" => (a_coach[i].abs(), lim.lateral, valid[i]),
            "step" => (step_acc[i], if in_switch[i] { lim.switch_step } else { lim.step }, valid[i]),
            "jerk" => (coach_r[i].jerk.abs(), if in_switch[i] { lim.switch_jerk } else { lim.jerk }, valid[i]),
            "rollRate" => (rate[i].abs(), lim.roll_rate, valid[i]),
            "rollAcceleration" => (roll_r[i].roll_acceleration.abs(), lim.roll_acceleration, valid[i]),
            "rollAngle" => (angle[i].abs(), lim.roll_angle, true),
            "force" => (force_c[i].abs(), force_lim_c, valid[i]),
            "travel" => ((coach_r[i].travel * 1000.0).abs(), c.free_play, valid[i]),
            "twist" => (twist_wb[i].abs().max(twist_pv[i].abs()), lim.twist, true),
            "excess" => ((-a_slow[i]).max(0.0), lim.excess, valid[i]),
            "freightLateral" => (a_fast[i].max(0.0), lim.freight_lateral, valid[i]),
            "freightForce" => (force_fast[i].abs().max(force_slow[i].abs()), force_lim_w, valid[i]),
            _ => (0.0, f64::INFINITY, false),
        }
    };
    let mut findings: Vec<Finding> = Vec::new();
    let mut summary = Map::new();
    let mut limits = Map::new();
    // the share of its limit a value takes
    let share = |v: f64, l: f64| if l > 0.0 { v / l } else { 0.0 };
    for (id, _, _) in CRITERIA {
        // the worst place by its share of the limit there: (value, limit, index)
        let mut best: Option<(f64, f64, usize)> = None;
        let mut open: Option<Finding> = None;
        // the limit outside the switches, as the page shows it
        let limit = match id {
            "step" => lim.step,
            "jerk" => lim.jerk,
            _ => metric(id, 0).1,
        };
        for i in 0..n {
            let (v, l, ok) = metric(id, i);
            if !ok || !v.is_finite() {
                if let Some(f) = open.take() {
                    findings.push(f);
                }
                continue;
            }
            if best.is_none_or(|(b, bl, _)| share(v, l) > share(b, bl)) {
                best = Some((v, l, i));
            }
            if v > l + 1e-9 {
                match open.as_mut() {
                    Some(f) => {
                        f.to = xs[i];
                        if share(v, l) > share(f.value, f.limit) {
                            f.value = v;
                            f.limit = l;
                            f.at = xs[i];
                        }
                    }
                    None => {
                        open = Some(Finding {
                            criterion: id,
                            from: xs[i],
                            to: xs[i],
                            at: xs[i],
                            value: v,
                            limit: l,
                        })
                    }
                }
            } else if let Some(f) = open.take() {
                findings.push(f);
            }
        }
        if let Some(f) = open.take() {
            findings.push(f);
        }
        limits.insert(id.into(), number(limit));
        let entry = match best {
            Some((v, l, i)) => {
                let mut e = json!({ "value": number(v), "at": number(xs[i]), "limit": number(l), "utilization": number(share(v, l)) });
                if let Some((t, st)) = line.locate(xs[i]) {
                    e["trackId"] = json!(t);
                    e["station"] = number(st);
                }
                e
            }
            None => Value::Null,
        };
        summary.insert(id.into(), entry);
    }
    limits.insert("switchStep".into(), number(lim.switch_step));
    limits.insert("switchJerk".into(), number(lim.switch_jerk));
    // a stretch broken by less than a metre is one stretch
    let mut merged: Vec<Finding> = Vec::new();
    for f in findings {
        if let Some(last) = merged.iter_mut().rev().find(|m| m.criterion == f.criterion) {
            if f.from - last.to < 1.0 {
                last.to = last.to.max(f.to);
                if share(f.value, f.limit) > share(last.value, last.limit) {
                    last.value = f.value;
                    last.limit = f.limit;
                    last.at = f.at;
                }
                continue;
            }
        }
        merged.push(f);
    }
    let place = |x: f64| match line.locate(x) {
        Some((t, st)) => json!({ "offset": number(x), "trackId": t, "station": number(st) }),
        None => json!({ "offset": number(x) }),
    };
    let findings_json: Vec<Value> = merged
        .iter()
        .map(|f| {
            json!({
                "criterion": f.criterion, "value": number(f.value), "limit": number(f.limit),
                "from": place(f.from), "to": place(f.to), "at": place(f.at),
            })
        })
        .collect();
    // where no design speed is stated
    let mut unchecked = Vec::new();
    let mut gap: Option<f64> = None;
    for i in 0..n {
        match (valid[i], gap) {
            (false, None) => gap = Some(xs[i]),
            (true, Some(a)) => {
                unchecked.push(json!({ "from": place(a), "to": place(xs[i]) }));
                gap = None;
            }
            _ => {}
        }
    }
    if let Some(a) = gap {
        unchecked.push(json!({ "from": place(a), "to": place(len) }));
    }

    let mut out = json!({
        "length": number(len),
        "offsets": line.offsets.iter().map(|&o| number(o)).collect::<Vec<_>>(),
        "summary": summary,
        "limits": limits,
        "findings": findings_json,
        "unchecked": unchecked,
        "switchZones": zones.iter().map(|&(a, b)| json!({ "from": place(a), "to": place(b) })).collect::<Vec<_>>(),
        "trains": { "coach": profiles.coach.is_some(), "fast": profiles.fast.is_some(), "slow": profiles.slow.is_some() },
    });

    if series {
        // every bin of the curves by its largest value, so that no peak is lost
        let bin = (len / 3000.0).max(step);
        let per = ((bin / step).round() as usize).max(1);
        let pick = |v: &dyn Fn(usize) -> f64| -> Vec<Value> {
            (0..n)
                .step_by(per)
                .map(|i0| {
                    let i1 = (i0 + per).min(n);
                    let mut best = v(i0);
                    for i in i0..i1 {
                        let x = v(i);
                        if x.abs() > best.abs() {
                            best = x;
                        }
                    }
                    if best.is_finite() { number(best) } else { Value::Null }
                })
                .collect()
        };
        let gated = |v: &[f64], i: usize| if valid[i] { v[i] } else { f64::NAN };
        let kmh = |v: &[f64], i: usize| if valid[i] { v[i] * 3.6 } else { f64::NAN };
        let x_out: Vec<Value> = (0..n).step_by(per).map(|i| number(xs[i])).collect();
        let curv: Vec<Value> = (0..n).step_by(per).map(|i| number(states[i].k * 1000.0)).collect();
        let cant: Vec<Value> = (0..n).step_by(per).map(|i| number(states[i].u)).collect();
        let dsg: Vec<Value> = (0..n).step_by(per).map(|i| design[i].map(number).unwrap_or(Value::Null)).collect();
        out["series"] = json!({
            "x": x_out,
            "curvature": curv,
            "cant": cant,
            "designSpeed": dsg,
            "speedCoach": pick(&|i| kmh(&v_coach, i)),
            "speedFast": pick(&|i| kmh(&v_fast, i)),
            "speedSlow": pick(&|i| kmh(&v_slow, i)),
            "lateral": pick(&|i| gated(&a_coach, i)),
            "step": pick(&|i| gated(&step_acc, i)),
            "jerk": pick(&|i| if valid[i] { coach_r[i].jerk } else { f64::NAN }),
            "felt": pick(&|i| if valid[i] { coach_r[i].felt } else { f64::NAN }),
            "rollRate": pick(&|i| gated(&rate, i)),
            "rollAcceleration": pick(&|i| if valid[i] { roll_r[i].roll_acceleration } else { f64::NAN }),
            "rollAngle": pick(&|i| angle[i]),
            "force": pick(&|i| gated(&force_c, i)),
            "forceRigid": pick(&|i| if valid[i] { coach_r[i].force_rigid / 1000.0 / axles_c } else { f64::NAN }),
            "travel": pick(&|i| if valid[i] { coach_r[i].travel * 1000.0 } else { f64::NAN }),
            "twistWheelbase": pick(&|i| twist_wb[i]),
            "twistPivots": pick(&|i| twist_pv[i]),
            "lateralSlow": pick(&|i| gated(&a_slow, i)),
            "lateralFast": pick(&|i| gated(&a_fast, i)),
            "forceFast": pick(&|i| gated(&force_fast, i)),
            "forceSlow": pick(&|i| gated(&force_slow, i)),
        });
    }
    Evaluation { json: out }
}
