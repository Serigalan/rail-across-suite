// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The assumptions of the noise study (`noiseDefaults`): proposals, each of
//! which may be set. Units as a planner writes them — dB(A), m, mm, km/h, s.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A group of trains: the reference vehicle it runs with (an OSRD vehicle by
/// its key; `auto` for the long-distance trains takes the high-speed train
/// where the way is faster than the intercity runs) and the share of its
/// vehicles braked by discs [%] — block brakes roughen the wheels, which then
/// roll louder.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Group {
    pub vehicle: String,
    pub disc_brakes: f64,
}

impl Default for Group {
    fn default() -> Self {
        Group {
            vehicle: String::new(),
            disc_brakes: 100.0,
        }
    }
}

/// The limits of a use by day and by night [dB(A)].
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Limit {
    pub day: f64,
    pub night: f64,
}

impl Default for Limit {
    fn default() -> Self {
        Limit { day: 59.0, night: 49.0 }
    }
}

/// The limits of each use: a detached house and an apartment building as a
/// home in a residential area, commerce and offices as in an industrial one —
/// the values of the 16th BImSchV for those areas.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Limits {
    pub detached_house: Limit,
    pub apartment_building: Limit,
    pub commercial: Limit,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            detached_house: Limit { day: 59.0, night: 49.0 },
            apartment_building: Limit { day: 59.0, night: 49.0 },
            commercial: Limit { day: 69.0, night: 59.0 },
        }
    }
}

impl Limits {
    /// The limits of a use by its word, or None for one this build does not know.
    pub fn of(&self, usage: &str) -> Option<Limit> {
        match usage {
            "detachedHouse" => Some(self.detached_house),
            "apartmentBuilding" => Some(self.apartment_building),
            "commercial" => Some(self.commercial),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// The three groups and how long a regional train stops at a station [s].
    pub regional: Group,
    pub long_distance: Group,
    pub freight: Group,
    pub dwell: f64,
    /// The level 25 m from the track of one train an hour, 100 m long, at
    /// 100 km/h, all its vehicles disc-braked [dB(A)].
    pub base_level: f64,
    /// How much the level rises when the speed is ten times as high [dB].
    pub speed_factor: f64,
    /// The speed below which a train is taken at it [km/h]: a train standing
    /// or starting is not silent.
    pub least_speed: f64,
    /// A tight curve and a wide one, by their radii [m], and how much louder
    /// each makes a train [dB]: wheels squealing.
    pub tight_radius: f64,
    pub tight_curve: f64,
    pub wide_radius: f64,
    pub wide_curve: f64,
    /// How much louder a train runs per 100 mm of cant deficiency or excess
    /// [dB], and the most that adds [dB]: the flanges pressed against the rail.
    pub cant_per_100: f64,
    pub cant_most: f64,
    /// How finely the tracks are laid out into sources [m].
    pub step: f64,
    /// How high a receiver is above the top of rail [m].
    pub receiver_height: f64,
    /// How far from the track a noise barrier stands where it does not say [m].
    pub barrier_offset: f64,
    /// How far a source is still heard [m].
    pub reach: f64,
    pub limits: Limits,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            regional: Group {
                vehicle: "osrd:emu-regional-train".into(),
                disc_brakes: 100.0,
            },
            long_distance: Group {
                vehicle: "auto".into(),
                disc_brakes: 100.0,
            },
            freight: Group {
                vehicle: "osrd:freight-train".into(),
                disc_brakes: 10.0,
            },
            dwell: 30.0,
            base_level: 51.0,
            speed_factor: 20.0,
            least_speed: 30.0,
            tight_radius: 300.0,
            tight_curve: 8.0,
            wide_radius: 500.0,
            wide_curve: 3.0,
            cant_per_100: 2.0,
            cant_most: 6.0,
            step: 5.0,
            receiver_height: 4.0,
            barrier_offset: 3.8,
            reach: 3000.0,
            limits: Limits::default(),
        }
    }
}

impl Settings {
    /// The settings as JSON states them, what is left out or no number taken from the defaults.
    pub fn from_json(v: &Value) -> Settings {
        let mut s: Settings = serde_json::from_value(v.clone()).unwrap_or_default();
        let d = Settings::default();
        let positive = |x: f64, or: f64| if x > 0.0 && x.is_finite() { x } else { or };
        s.step = positive(s.step, d.step).max(0.5);
        s.least_speed = positive(s.least_speed, d.least_speed);
        s.reach = positive(s.reach, d.reach);
        s.speed_factor = positive(s.speed_factor, d.speed_factor);
        if !(s.receiver_height >= 0.0) {
            s.receiver_height = d.receiver_height;
        }
        if !(s.barrier_offset >= 0.0) {
            s.barrier_offset = d.barrier_offset;
        }
        for g in [&mut s.regional, &mut s.long_distance, &mut s.freight] {
            if !(g.disc_brakes >= 0.0 && g.disc_brakes <= 100.0) {
                g.disc_brakes = 100.0;
            }
        }
        s
    }

    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).expect("settings as JSON")
    }

    /// The group of trains by its word.
    pub fn group(&self, name: &str) -> Option<&Group> {
        match name {
            "regional" => Some(&self.regional),
            "longDistance" => Some(&self.long_distance),
            "freight" => Some(&self.freight),
            _ => None,
        }
    }
}
