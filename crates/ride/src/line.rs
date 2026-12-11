// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A way laid out as one run of elements, in the direction it is run: the
//! curvature, the cant and the design speed along it, and where each of its
//! stations lies on a track.
//!
//! Curvature [1/m] and cant [mm] are signed as the bands sign them — right
//! curves and their cant positive — seen in the direction of running: a track
//! run against its stationing has both turned over. A transition changes
//! both along its form: straight on a clothoid, along 3t² − 2t³ on a Bloss
//! transition, whose cant ramp is curved as well. An element cut by the way's
//! end keeps its form; only the part run along counts.

use std::collections::HashMap;

use rail_across_geom::cant::{cant_ends, curved_ramp};
use rail_across_geom::kind::is_transition;
use rail_across_js::js_string;
use rail_across_track::bands::element_spans;
use rail_across_track::util::elements;
use serde_json::Value;

use crate::routes::Piece;

/// One element along the way: the part run along `from`–`to`, the whole
/// element `e0`–`e1` (way stations, e0 < e1), its curvature and cant at e0
/// and e1, their forms, its design speed [km/h], and whether it is an
/// element of a switch (it names one).
#[derive(Clone, Debug)]
pub struct Span {
    pub from: f64,
    pub to: f64,
    pub e0: f64,
    pub e1: f64,
    pub k0: f64,
    pub k1: f64,
    pub u0: f64,
    pub u1: f64,
    pub bloss_k: bool,
    pub bloss_u: bool,
    pub speed: Option<f64>,
    pub switch: bool,
}

/// The state of the track at a station: curvature [1/m], cant [mm], roll
/// angle φ [rad] and its slope φ′ [rad/m], the design speed [km/h].
#[derive(Clone, Copy, Debug, Default)]
pub struct State {
    pub k: f64,
    pub u: f64,
    pub phi: f64,
    pub dphi: f64,
    pub speed: Option<f64>,
}

/// A way's run of elements, and its pieces with the station each begins at.
#[derive(Clone, Debug)]
pub struct Line {
    pub spans: Vec<Span>,
    pub length: f64,
    pub pieces: Vec<Piece>,
    pub offsets: Vec<f64>,
    pub rail_distance: f64,
}

fn inv(r: Option<f64>) -> f64 {
    match r {
        Some(r) if r != 0.0 && r.is_finite() => 1.0 / r,
        _ => 0.0,
    }
}

fn num(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

/// The share F(t) of a change along its form, and its first two derivatives.
pub fn shape(bloss: bool, t: f64) -> (f64, f64, f64) {
    if bloss {
        (t * t * (3.0 - 2.0 * t), 6.0 * t * (1.0 - t), 6.0 - 12.0 * t)
    } else {
        (t, 1.0, 0.0)
    }
}

impl Line {
    /// The way of `pieces` over `tracks` (as the store holds them).
    pub fn new(tracks: &[Value], pieces: &[Piece], rail_distance: f64) -> Line {
        let by_id: HashMap<String, &Value> = tracks.iter().map(|t| (js_string(t.get("id")), t)).collect();
        let mut spans = Vec::new();
        let mut offsets = Vec::new();
        let mut at = 0.0;
        for p in pieces {
            offsets.push(at);
            let len = (p.end - p.start).abs();
            let Some(track) = by_id.get(&p.track_id) else {
                at += len;
                continue;
            };
            let els = elements(track);
            let up = p.end >= p.start;
            let (lo, hi) = (p.start.min(p.end), p.start.max(p.end));
            // way station of a track station
            let along = |s: f64| if up { at + (s - p.start) } else { at + (p.start - s) };
            let mut here: Vec<Span> = Vec::new();
            for (i, a, b) in element_spans(els) {
                if b <= lo + 1e-9 || a >= hi - 1e-9 {
                    continue;
                }
                let el = &els[i];
                let (k_a, k_b) = if is_transition(el) {
                    (inv(num(el, "r1")), inv(num(el, "r2")))
                } else {
                    let k = inv(num(el, "radius"));
                    (k, k)
                };
                let (u_a, u_b) = cant_ends(els, i);
                let bloss_k = is_transition(el) && el.get("transitionType").and_then(Value::as_str) == Some("bloss");
                let speed = num(el, "speed").filter(|v| *v > 0.0);
                let switch = el.get("switchId").is_some_and(|v| !v.is_null());
                let (from, to) = (along(a.max(lo)), along(b.min(hi)));
                let (e_a, e_b) = (along(a), along(b));
                let span = if up {
                    Span {
                        from,
                        to,
                        e0: e_a,
                        e1: e_b,
                        k0: k_a,
                        k1: k_b,
                        u0: u_a,
                        u1: u_b,
                        bloss_k,
                        bloss_u: curved_ramp(el),
                        speed,
                        switch,
                    }
                } else {
                    // run against the stationing: the element turned over, its signs too
                    Span {
                        from: to,
                        to: from,
                        e0: e_b,
                        e1: e_a,
                        k0: -k_b,
                        k1: -k_a,
                        u0: -u_b,
                        u1: -u_a,
                        bloss_k,
                        bloss_u: curved_ramp(el),
                        speed,
                        switch,
                    }
                };
                here.push(span);
            }
            if !up {
                here.reverse();
            }
            spans.extend(here);
            at += len;
        }
        Line {
            spans,
            length: at,
            pieces: pieces.to_vec(),
            offsets,
            rail_distance,
        }
    }

    /// The span holding `x`, from its left (`side` < 0) or its right: at a
    /// joint the one before or the one after it.
    fn span_at(&self, x: f64, side: i8) -> Option<&Span> {
        if self.spans.is_empty() {
            return None;
        }
        let x = x.clamp(0.0, self.length);
        let i = self.spans.partition_point(|s| s.to <= x);
        let mut i = i.min(self.spans.len() - 1);
        if side < 0 && i > 0 && (x - self.spans[i].from).abs() < 1e-9 {
            i -= 1;
        }
        if side >= 0 && x >= self.spans[i].to - 1e-9 && i + 1 < self.spans.len() {
            i += 1;
        }
        self.spans.get(i)
    }

    /// The state at `x` (beyond the ends as they end).
    pub fn state(&self, x: f64, side: i8) -> State {
        let Some(sp) = self.span_at(x, side) else {
            return State::default();
        };
        let len = sp.e1 - sp.e0;
        let t = if len > 0.0 {
            ((x.clamp(0.0, self.length) - sp.e0) / len).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let (fk, _, _) = shape(sp.bloss_k, t);
        let (fu, fu1, _) = shape(sp.bloss_u, t);
        let k = sp.k0 + (sp.k1 - sp.k0) * fk;
        let u = sp.u0 + (sp.u1 - sp.u0) * fu;
        let s = self.rail_distance;
        let w = (u / 1000.0 / s).clamp(-0.999_999, 0.999_999);
        let du = if len > 0.0 { (sp.u1 - sp.u0) * fu1 / len / 1000.0 } else { 0.0 };
        let phi = w.asin();
        let dphi = du / s / (1.0 - w * w).sqrt();
        State {
            k,
            u,
            phi,
            dphi,
            speed: sp.speed,
        }
    }

    /// The stretches of the way that run through switches, [from, to] in
    /// running order, neighbours joined.
    pub fn switch_stretches(&self) -> Vec<(f64, f64)> {
        let mut out: Vec<(f64, f64)> = Vec::new();
        for sp in self.spans.iter().filter(|s| s.switch) {
            match out.last_mut() {
                Some(last) if sp.from - last.1 < 1e-6 => last.1 = last.1.max(sp.to),
                _ => out.push((sp.from, sp.to)),
            }
        }
        out
    }

    /// The cant [mm] at `x`, as it holds at the ends beyond them.
    pub fn cant(&self, x: f64) -> f64 {
        self.state(x, 1).u
    }

    /// The joints of the elements along the way.
    pub fn joints(&self) -> Vec<f64> {
        self.spans.iter().skip(1).map(|s| s.from).collect()
    }

    /// The track and its station of a way station.
    pub fn locate(&self, x: f64) -> Option<(String, f64)> {
        if self.pieces.is_empty() {
            return None;
        }
        let i = self.offsets.partition_point(|o| *o <= x).saturating_sub(1).min(self.pieces.len() - 1);
        let p = &self.pieces[i];
        let d = (x - self.offsets[i]).max(0.0);
        let station = if p.end >= p.start {
            (p.start + d).min(p.end)
        } else {
            (p.start - d).max(p.end)
        };
        Some((p.track_id.clone(), station))
    }
}
