// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The highest speed a way allows by its figures (`maxSpeedRide`): at every
//! station the fastest speed, on a step of 5 km/h, at which no figure passes
//! its limit there.
//!
//! The way is read at one speed after the other, from the highest down, each
//! time all of it at that one speed — the passenger train at it, the fastest
//! freight train at it as far as the wagon may run, the slowest at its share
//! of it (as `evaluate` takes the design speed). A station takes the first
//! speed at which no finding covers it; the criterion that stopped the speed
//! above it is what governs there. A figure does not change much with the
//! speed of a train far off, so the speeds read one at a time stand for a
//! train running each stretch at its own. Where no speed holds every limit —
//! the twist or the roll angle, which no speed changes — the station has none,
//! and the criterion is named. Where an element states no design speed the
//! way is not read (`unchecked`), as in `evaluate`.

use rail_across_js::number;
use serde_json::{Value, json};

use crate::evaluate::{Profile, Profiles, evaluate};
use crate::line::Line;
use crate::settings::Settings;

/// The runs of the three trains when the passenger train runs at `v` [m/s]
/// all along, but for the turnouts of `held` — (from, to, speed [m/s]) — that it
/// runs at their own speed where that is the lower.
fn profiles_at(v: f64, s: &Settings, len: f64, held: &[(f64, f64, f64)]) -> Profiles {
    let w = &s.wagon;
    let run = |rule: &dyn Fn(f64) -> f64| {
        let mut positions = vec![0.0];
        let mut speeds = vec![rule(v)];
        for &(a, b, h) in held.iter().filter(|h| h.2 < v) {
            let (a, b) = (a.max(*positions.last().unwrap_or(&0.0)), b.min(len));
            if b <= a {
                continue;
            }
            positions.extend([a, a, b, b]);
            speeds.extend([rule(v), rule(h), rule(h), rule(v)]);
        }
        positions.push(len.max(positions.last().copied().unwrap_or(0.0) + 1.0).max(1.0));
        speeds.push(rule(v));
        Profile {
            positions,
            speeds,
            train_length: 0.0,
        }
    };
    let fast = |c: f64| c.min(w.max_speed / 3.6);
    let slow = |c: f64| c.min((c * w.slow_share).max(w.slow_min / 3.6));
    Profiles {
        coach: Some(run(&|c| c)),
        fast: Some(run(&fast)),
        slow: Some(run(&slow)),
    }
}

/// The stations each finding of an answer covers, as the criterion that fails
/// there. Within a switch zone a finding counts only on the turnout's own
/// elements: the coach whose leading pivot runs into the branch while its
/// middle is still on the track before stands for the turnout's speed, and a
/// train that diverges is held to it from the switch's tip on — not the
/// track before it, as the speed signalled for a diverging route.
fn failing<'a>(answer: &'a Value, n: usize, grid: f64, stretches: &[(f64, f64)]) -> Vec<Option<&'a str>> {
    let zones: Vec<(f64, f64)> = answer["switchZones"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|z| (z["from"]["offset"].as_f64().unwrap_or(0.0), z["to"]["offset"].as_f64().unwrap_or(0.0)))
        .collect();
    let station = |x: f64| ((x / grid).round().max(0.0) as usize).min(n - 1);
    let mut fails: Vec<Option<&str>> = vec![None; n];
    let mark = |fails: &mut Vec<Option<&'a str>>, i: usize, c: &'a str| {
        fails[i].get_or_insert(c);
    };
    for f in answer["findings"].as_array().into_iter().flatten() {
        let a = f["from"]["offset"].as_f64().unwrap_or(0.0);
        let b = f["to"]["offset"].as_f64().unwrap_or(0.0).max(a);
        let criterion = f["criterion"].as_str().unwrap_or("");
        let (ia, ib) = (station(a), station(b));
        let mut any = false;
        let mut nearest: Option<(f64, usize)> = None;
        for i in ia..=ib {
            let x = i as f64 * grid;
            match zones.iter().find(|z| x >= z.0 - 1e-9 && x <= z.1 + 1e-9) {
                None => {
                    mark(&mut fails, i, criterion);
                    any = true;
                }
                Some(z) => {
                    let on = stretches.iter().any(|t| x >= t.0 - 1e-9 && x <= t.1 + 1e-9);
                    if on {
                        mark(&mut fails, i, criterion);
                        any = true;
                    } else {
                        // the turnout's nearest station within this zone
                        for t in stretches.iter().filter(|t| t.1 > z.0 && t.0 < z.1) {
                            let y = x.clamp(t.0.max(z.0), t.1.min(z.1));
                            let d = (y - x).abs();
                            if nearest.is_none_or(|(e, _)| d < e) {
                                nearest = Some((d, (y / grid).ceil().min((t.1.min(z.1) / grid).floor()).max(0.0) as usize));
                            }
                        }
                    }
                }
            }
        }
        if !any {
            if let Some((_, i)) = nearest {
                mark(&mut fails, i.min(n - 1), criterion);
            }
        }
    }
    fails
}

/// The figures no speed changes: where they fail, no slower step helps.
const STEADY: [&str; 2] = ["twist", "rollAngle"];

/// How far behind a turnout a train that ran through it slower is read once
/// more, the turnout held at its own speed [m].
const BEHIND: f64 = 1000.0;

/// The highest speed of the stations marked `open`, from `top` down: coarse
/// first, four steps at a time, then the steps between for the stations
/// still open, and the narrow windows the coarse steps passed over — a curve
/// with much cant, where the slow train fails below and the fast one above —
/// for the stations no coarse step let pass. `read(v)` gives what fails at
/// every station at v. Gives (vmax, governing) per station.
fn search(n: usize, top: f64, step: f64, open: &[bool], read: &mut dyn FnMut(f64) -> Vec<Option<String>>) -> (Vec<Option<f64>>, Vec<Option<String>>) {
    let coarse = 4.0 * step;
    let mut pass: Vec<Option<f64>> = vec![None; n];
    let mut stopped: Vec<Option<String>> = vec![None; n];
    let mut moving = vec![false; n];
    let mut coarse_read: Vec<i64> = Vec::new();
    let key = |v: f64| (v * 1000.0).round() as i64;
    let mut v = top;
    while v >= step - 1e-9 {
        let fails = read(v);
        coarse_read.push(key(v));
        let mut left = false;
        for i in 0..n {
            if !open[i] || pass[i].is_some() {
                continue;
            }
            match &fails[i] {
                None => pass[i] = Some(v),
                Some(c) => {
                    moving[i] |= !STEADY.contains(&c.as_str());
                    stopped[i] = Some(c.clone());
                    left = true;
                }
            }
        }
        if !left {
            break;
        }
        v -= coarse;
        if v < step - 1e-9 && v > -coarse + step {
            v = step; // the slowest step is always read
        }
    }
    // the steps between a station's coarse speed and the one above it
    let mut vmax = pass.clone();
    let mut governing: Vec<Option<String>> = (0..n).map(|i| if pass[i] == Some(top) { None } else { stopped[i].clone() }).collect();
    let mut k = coarse - step;
    while k > 1e-9 {
        let speeds: std::collections::BTreeSet<i64> = (0..n)
            .filter(|&i| open[i])
            .filter_map(|i| pass[i].filter(|p| *p < top).map(|p| p + k))
            .filter(|v| *v <= top + 1e-9)
            .map(key)
            .collect();
        for kv in speeds {
            let v = kv as f64 / 1000.0;
            let fails = read(v);
            for i in (0..n).filter(|&i| open[i]) {
                let Some(p) = pass[i] else { continue };
                if (p + k - v).abs() > 1e-6 || vmax[i].is_some_and(|m| m > p + 1e-9) {
                    continue;
                }
                match &fails[i] {
                    None => vmax[i] = Some(v),
                    Some(c) => governing[i] = Some(c.clone()),
                }
            }
        }
        k -= step;
    }
    // the windows between the coarse steps, for the stations none of them let pass
    let mut waiting: Vec<usize> = (0..n).filter(|&i| open[i] && pass[i].is_none() && moving[i]).collect();
    let mut above: Vec<Option<String>> = vec![None; n];
    let mut v = top;
    while !waiting.is_empty() && v >= step - 1e-9 {
        let fails = read(v);
        let fresh = !coarse_read.contains(&key(v));
        waiting.retain(|&i| match &fails[i] {
            None if fresh => {
                vmax[i] = Some(v);
                governing[i] = above[i].clone();
                false
            }
            None => true,
            Some(c) => {
                above[i] = Some(c.clone());
                true
            }
        });
        v -= step;
    }
    (vmax, governing)
}

/// The highest speed along the way of `line`, from `top` [km/h] down in steps of
/// `step` [km/h], read on a grid of `grid` [m]: `{ grid, length, offsets, vmax,
/// governing, unchecked, held }`, `vmax[i]` [km/h] or null where no speed
/// holds, `governing[i]` the criterion that stops the next step up (null where
/// `top` itself holds), `held` the stretches [from, to] where the train was held
/// to a turnout's speed, which say nothing of the track there.
///
/// Every speed read is the whole way at that speed. A turnout the way runs
/// through slower than the track around it then stands for the train that
/// diverges at that speed: behind it the coach still swings from the branch
/// it ran through too fast. So the stations behind such a turnout are read
/// once more with the train held to the turnout's own speed in it, and keep
/// the higher of the two — what a train held there, as it is, may run.
pub fn max_speed(line: &Line, s: &Settings, top: f64, step: f64, grid: f64) -> Value {
    let len = line.length;
    let grid = grid.max(0.25);
    let step = step.max(1.0);
    let n = ((len / grid).ceil() as usize).max(1) + 1;
    // the figures are read on a 1 m grid at least: the speed does not need more
    let mut fine = s.clone();
    fine.step = fine.step.max(1.0);
    let stretches = line.switch_stretches();
    let unchecked = evaluate(line, &profiles_at(top / 3.6, &fine, len, &[]), &fine, false).json["unchecked"].clone();

    let mut cache: std::collections::BTreeMap<i64, Value> = std::collections::BTreeMap::new();
    let mut read = |v: f64| -> Vec<Option<String>> {
        let answer = cache
            .entry((v * 1000.0).round() as i64)
            .or_insert_with(|| evaluate(line, &profiles_at(v / 3.6, &fine, len, &[]), &fine, false).json);
        failing(answer, n, grid, &stretches).into_iter().map(|c| c.map(str::to_string)).collect()
    };
    let (mut vmax, mut governing) = search(n, top, step, &vec![true; n], &mut read);

    // the turnouts run slower than `top`, at their own speed
    let station = |x: f64| ((x / grid).round().max(0.0) as usize).min(n - 1);
    // only a turnout's curved leg holds a train back: a straight one never does,
    // however low the first reading behind a slow turnout left it
    let curved = |a: f64, b: f64| {
        line.spans
            .iter()
            .any(|sp| sp.switch && sp.to > a + 1e-9 && sp.from < b - 1e-9 && (sp.k0.abs() > 1e-9 || sp.k1.abs() > 1e-9))
    };
    // (from, to, held until, speed): held until the coach's rear pivot is off the turnout as well
    let held: Vec<(f64, f64, f64, f64)> = stretches
        .iter()
        .filter(|&&(a, b)| curved(a, b))
        .filter_map(|&(a, b)| {
            let lowest = (station(a)..=station(b)).map(|i| vmax[i].unwrap_or(0.0)).fold(f64::INFINITY, f64::min);
            (lowest < top).then_some((a, b, (b + s.coach.pivots).min(len), lowest.max(step)))
        })
        .collect();
    // the stretches behind the turnouts where the train is still held
    let tails: Vec<(f64, f64)> = held.iter().map(|&(_, b, end, _)| (b, end)).filter(|t| t.1 > t.0).collect();
    let mut kept: Vec<(f64, f64)> = Vec::new();
    // read again: what lies behind a held turnout, but its own elements — another
    // turnout's among it
    let behind: Vec<bool> = (0..n)
        .map(|i| {
            let x = i as f64 * grid;
            let own = held.iter().any(|h| x >= h.0 - 1e-9 && x <= h.1 + 1e-9);
            !own && vmax[i].is_none_or(|m| m < top) && held.iter().any(|h| x > h.1 && x <= h.2 + BEHIND)
        })
        .collect();
    if behind.iter().any(|&b| b) {
        kept = tails;
        let held_ms: Vec<(f64, f64, f64)> = held.iter().map(|&(a, _, end, h)| (a, end, h / 3.6)).collect();
        let mut cache: std::collections::BTreeMap<i64, Value> = std::collections::BTreeMap::new();
        let mut read = |v: f64| -> Vec<Option<String>> {
            let answer = cache
                .entry((v * 1000.0).round() as i64)
                .or_insert_with(|| evaluate(line, &profiles_at(v / 3.6, &fine, len, &held_ms), &fine, false).json);
            failing(answer, n, grid, &stretches).into_iter().map(|c| c.map(str::to_string)).collect()
        };
        let (again, why) = search(n, top, step, &behind, &mut read);
        for i in (0..n).filter(|&i| behind[i]) {
            if again[i].unwrap_or(0.0) > vmax[i].unwrap_or(0.0) {
                vmax[i] = again[i];
                governing[i] = why[i].clone();
            }
        }
    }
    json!({
        "grid": number(grid),
        "length": number(len),
        "offsets": line.offsets.iter().map(|&o| number(o)).collect::<Vec<_>>(),
        "vmax": vmax.iter().map(|v| v.map(number).unwrap_or(Value::Null)).collect::<Vec<_>>(),
        "governing": governing.iter().map(|g| g.as_ref().map(|c| json!(c)).unwrap_or(Value::Null)).collect::<Vec<_>>(),
        "unchecked": unchecked,
        "held": kept.iter().map(|&(a, b)| json!([number(a), number(b)])).collect::<Vec<_>>(),
        "top": number(top),
        "step": number(step),
    })
}
