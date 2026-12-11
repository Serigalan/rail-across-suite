// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The reference vehicles and the limits (`rideDefaults`): proposals, each of
//! which the page lets the user set. Units as a planner writes them — t, m,
//! mm, kN, km/h —; the evaluation converts.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The reference coach: a body on air springs over two bogies 18 m apart,
/// each led by the track elastically, its centre of gravity 1.7 m above the
/// top of rail.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Coach {
    /// The distance of the bogie pivots [m]: where the body is led, a step
    /// reaching it at the front and then at the rear.
    pub pivots: f64,
    /// The wheelbase of a bogie [m]: the bogie rolls with the mean of its
    /// wheelsets, so a kink of the cant ramp turns its roll over that length.
    pub wheelbase: f64,
    /// The centre of gravity above the top of rail [m].
    pub cog_height: f64,
    /// The body [t] and both bogies together [t].
    pub body_mass: f64,
    pub bogie_mass: f64,
    /// The bogies' centre of gravity above the top of rail [m].
    pub bogie_height: f64,
    /// The plane of the secondary springs above the top of rail [m].
    pub spring_height: f64,
    /// The body's radius of gyration about its long axis [m].
    pub gyration: f64,
    /// The body's radius of gyration in yaw [m]: a body 26.4 m long, its
    /// mass spread evenly, 26.4 / √12 ≈ 7.6 m. Near half the pivot distance
    /// each pivot takes its bogie's step almost alone (Kall 1939).
    pub yaw_gyration: f64,
    /// The secondary suspension: lateral stiffness [kN/m], roll stiffness
    /// [kNm/rad], lateral damping [kNs/m], roll damping [kNms/rad].
    pub lateral_stiffness: f64,
    pub roll_stiffness: f64,
    pub lateral_damping: f64,
    pub roll_damping: f64,
    /// Each bogie's guidance by the track [kN/m] and its damping [kNs/m]:
    /// the track, the wheelsets and the bogie frame give way under the
    /// guiding force (Kall after Heumann: 100 000 kg/m ≈ 1000 kN/m), so the
    /// bogie swings into a step of the lateral acceleration at its own
    /// frequency (about 2 Hz), its swing dying out within the first one.
    pub guidance_stiffness: f64,
    pub guidance_damping: f64,
    /// The lateral travel of the secondary springs up to the hard stop [mm]:
    /// the free play and the soft bump stop behind it, a plausible 60 mm
    /// until vehicles measured say otherwise.
    pub free_play: f64,
    /// The time the body needs to follow a change of the lateral
    /// acceleration [s]: what changes within it counts as a step — about a
    /// quarter of its lowest sway's period.
    pub step_time: f64,
    pub axles: f64,
}

impl Default for Coach {
    fn default() -> Self {
        Coach {
            pivots: 18.0,
            wheelbase: 2.5,
            cog_height: 1.7,
            body_mass: 30.0,
            bogie_mass: 10.0,
            bogie_height: 0.5,
            spring_height: 1.0,
            gyration: 1.1,
            yaw_gyration: 7.6,
            lateral_stiffness: 700.0,
            roll_stiffness: 1500.0,
            lateral_damping: 58.0,
            roll_damping: 65.0,
            guidance_stiffness: 1000.0,
            guidance_damping: 60.0,
            free_play: 60.0,
            step_time: 0.4,
            axles: 4.0,
        }
    }
}

/// The reference wagon: four axles on bogies of the Y25 kind, no secondary
/// suspension, empty and loaded; it runs between a share of the design speed
/// and its own top speed.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Wagon {
    /// The wheelbase of a bogie [m] and the distance of the bogie pivots [m]:
    /// the bases the twist is read over.
    pub wheelbase: f64,
    pub pivots: f64,
    /// Loaded: mass [t], centre of gravity above the top of rail [m] — the
    /// lateral force is the loaded wagon's; the twist limit stands for the
    /// empty one, stiff and light.
    pub loaded_mass: f64,
    pub loaded_cog: f64,
    pub axles: f64,
    /// The fastest freight train [km/h]; the slowest as a share of the design
    /// speed, not below `slow_min` [km/h] and not above the design speed.
    pub max_speed: f64,
    pub slow_share: f64,
    pub slow_min: f64,
    /// Rolling on the primary springs: the roll pole above the top of rail
    /// [m], the radius of gyration [m], the roll frequency loaded [Hz] and
    /// the damping ratio standing in for the friction dampers.
    pub roll_pole: f64,
    pub gyration: f64,
    pub roll_frequency: f64,
    pub roll_damping: f64,
}

impl Default for Wagon {
    fn default() -> Self {
        Wagon {
            wheelbase: 1.8,
            pivots: 14.0,
            loaded_mass: 90.0,
            loaded_cog: 2.0,
            axles: 4.0,
            max_speed: 100.0,
            slow_share: 0.5,
            slow_min: 40.0,
            roll_pole: 0.5,
            gyration: 1.0,
            roll_frequency: 1.2,
            roll_damping: 0.1,
        }
    }
}

/// The limits, each a proposal.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Limits {
    /// Coach: lateral acceleration at the rail [m/s²], its step where it
    /// changes faster than the body follows [m/s²] (a curvature step: 0.57 as
    /// a rulebook's 86 mm of cant deficiency, 0.70 at its discretion), jerk
    /// in the body over the pivots [m/s³], roll rate [°/s], the body's roll acceleration at
    /// its centre of gravity [m/s²], roll angle [°].
    pub lateral: f64,
    pub step: f64,
    /// Jerk in the body over the pivots [m/s³]: 3.0 holds a rulebook's radii
    /// without transition (at most 2.94, at 100 km/h); it grows with the
    /// step, not with the speed, so above 100 km/h it lets steps through
    /// that a rulebook, reading the jerk over the coach's length, does not.
    pub jerk: f64,
    pub roll_rate: f64,
    pub roll_acceleration: f64,
    pub roll_angle: f64,
    /// In the switches' stretches, where a rulebook allows more too: the step
    /// [m/s²] and the jerk [m/s³]. Vogel (1936, after Kall 1939) found the
    /// entry into a turnout of R 500 well bearable at 65 km/h (0.65 m/s²,
    /// 3.5 m/s³ over the pivots) and very unpleasant at 70 (0.76, 4.1); the
    /// turnouts' usual speeds — R 190 at 40, 300 at 50, 760 at 80, 1200 at
    /// 100 km/h — step by about 0.65 m/s².
    pub switch_step: f64,
    pub switch_jerk: f64,
    /// The coach's lateral force per axle [kN]: what it puts into the track
    /// at the limit of the lateral acceleration, quasi-static, and 30 % more
    /// for its suspension swinging — 40 t / 4 axles · 0.85 m/s² · 1.3 ≈ 11 kN.
    pub force: f64,
    /// Wagon: twist of the track [mm/m], the lateral acceleration of the
    /// slowest freight train towards the inside of a curve [m/s²] (cant
    /// excess) and of the fastest towards the outside [m/s²], the lateral
    /// force per axle loaded [kN], as the coach's: 22.5 t · 0.85 m/s² · 1.3 ≈ 25 kN.
    pub twist: f64,
    pub excess: f64,
    pub freight_lateral: f64,
    pub freight_force: f64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            lateral: 0.85,
            step: 0.57,
            jerk: 3.0,
            roll_rate: 2.5,
            roll_acceleration: 0.12,
            roll_angle: 6.13,
            switch_step: 0.70,
            switch_jerk: 3.8,
            force: 11.0,
            twist: 2.5,
            excess: 0.7,
            freight_lateral: 0.85,
            freight_force: 25.0,
        }
    }
}

/// Everything the evaluation is set by.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub coach: Coach,
    pub wagon: Wagon,
    pub limits: Limits,
    /// The distance of the running circles [m].
    pub rail_distance: f64,
    /// How finely a way is read [m].
    pub step: f64,
    /// How far a way runs on along a track another way already runs along in
    /// the same direction before it ends [m].
    pub cover: f64,
    /// The most ways looked for.
    pub max_routes: usize,
    /// The highest speed the search for a way's highest speed starts at
    /// [km/h]: the top of the rulebook's range (LP.ALL.01).
    pub top_speed: f64,
    /// The acceleration and braking the curve of a track's highest speed by
    /// the figures is laid with beneath its points [m/s²].
    pub curve_acceleration: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            coach: Coach::default(),
            wagon: Wagon::default(),
            limits: Limits::default(),
            rail_distance: 1.5,
            step: 0.25,
            cover: 500.0,
            max_routes: 5000,
            top_speed: 300.0,
            curve_acceleration: 1.0,
        }
    }
}

impl Settings {
    /// The settings a page sends, what it leaves out taken from the defaults.
    pub fn from_json(v: &Value) -> Settings {
        let mut s: Settings = serde_json::from_value(v.clone()).unwrap_or_default();
        // A value that is no number or not positive falls back to its default.
        let d = Settings::default();
        if !(s.step > 0.0) {
            s.step = d.step;
        }
        if !(s.rail_distance > 0.0) {
            s.rail_distance = d.rail_distance;
        }
        if !(s.coach.pivots > 0.0) {
            s.coach.pivots = d.coach.pivots;
        }
        if !(s.coach.wheelbase > 0.0) {
            s.coach.wheelbase = d.coach.wheelbase;
        }
        if !(s.coach.yaw_gyration > 0.0) {
            s.coach.yaw_gyration = d.coach.yaw_gyration;
        }
        if !(s.coach.guidance_stiffness > 0.0) {
            s.coach.guidance_stiffness = d.coach.guidance_stiffness;
        }
        if !(s.coach.guidance_damping >= 0.0) {
            s.coach.guidance_damping = d.coach.guidance_damping;
        }
        if !(s.wagon.pivots > 0.0) {
            s.wagon.pivots = d.wagon.pivots;
        }
        if !(s.wagon.wheelbase > 0.0) {
            s.wagon.wheelbase = d.wagon.wheelbase;
        }
        if !(s.top_speed > 0.0) {
            s.top_speed = d.top_speed;
        }
        if !(s.curve_acceleration > 0.0) {
            s.curve_acceleration = d.curve_acceleration;
        }
        if s.max_routes == 0 {
            s.max_routes = d.max_routes;
        }
        s
    }

    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}
