// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The level a train sends out at a point of the track, as heard 25 m away
//! (the emission level, L_m,E), for one train an hour:
//!
//!   L = base + 10 lg(5 − 0.04 p) + 10 lg(l / 100 m) + k lg(v / 100 km/h) + D_curve + D_cant
//!
//! — p the share of disc-braked vehicles [%] (all of them 0 dB, none 7 dB),
//! l the train's length, v its speed (not below a least speed), k the speed
//! factor; D_curve for a curve tighter than the tight or the wide radius,
//! D_cant growing with the cant deficiency or excess the train runs with,
//! I = 11.8 v² / R − u [mm], up to its most. The terms of the brakes, the length
//! and the curve are those Schall 03 had in its version of 1990; the speed's
//! and the cant's are this model's.

use crate::settings::Settings;

/// What a train meets at a point: its speed [km/h], the curvature [1/m] and
/// the cant [mm] there, signed alike in its direction of running (right
/// curves and their cant positive), its length [m] and the share of its
/// vehicles braked by discs [%].
#[derive(Clone, Copy, Debug)]
pub struct Passage {
    pub speed: f64,
    pub curvature: f64,
    pub cant: f64,
    pub length: f64,
    pub disc_brakes: f64,
}

/// The cant deficiency (positive) or excess (negative) a train runs with [mm].
pub fn cant_deficiency(speed: f64, curvature: f64, cant: f64) -> f64 {
    11.8 * speed * speed * curvature - cant
}

/// How much louder a curve of this curvature makes a train [dB].
pub fn curve_term(curvature: f64, s: &Settings) -> f64 {
    if curvature == 0.0 || !curvature.is_finite() {
        return 0.0;
    }
    let radius = 1.0 / curvature.abs();
    if radius < s.tight_radius {
        s.tight_curve
    } else if radius < s.wide_radius {
        s.wide_curve
    } else {
        0.0
    }
}

/// How much louder a cant deficiency or excess makes a train [dB].
pub fn cant_term(deficiency: f64, s: &Settings) -> f64 {
    (s.cant_per_100 * deficiency.abs() / 100.0).clamp(0.0, s.cant_most.max(0.0))
}

/// The terms of a passage, each in dB: { base, brakes, length, speed, curve, cant }.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Terms {
    pub base: f64,
    pub brakes: f64,
    pub length: f64,
    pub speed: f64,
    pub curve: f64,
    pub cant: f64,
}

impl Terms {
    pub fn total(&self) -> f64 {
        self.base + self.brakes + self.length + self.speed + self.curve + self.cant
    }
}

/// The terms of one train an hour passing as `p` says.
pub fn terms(p: &Passage, s: &Settings) -> Terms {
    let v = p.speed.max(s.least_speed);
    let disc = p.disc_brakes.clamp(0.0, 100.0);
    Terms {
        base: s.base_level,
        brakes: 10.0 * (5.0 - 0.04 * disc).log10(),
        length: 10.0 * (p.length.max(1.0) / 100.0).log10(),
        speed: s.speed_factor * (v / 100.0).log10(),
        curve: curve_term(p.curvature, s),
        cant: cant_term(cant_deficiency(v, p.curvature, p.cant), s),
    }
}

/// The emission level of one train an hour passing as `p` says [dB(A)].
pub fn level(p: &Passage, s: &Settings) -> f64 {
    terms(p, s).total()
}
