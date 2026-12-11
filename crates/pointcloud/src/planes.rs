// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Planes found in a patch of points by RANSAC (the 3D window's "Flächen
//! erkennen", in measuring and in re-referencing): one plane after the other,
//! the largest first — three points drawn at random span a candidate, the one
//! that most points lie within `threshold` of wins (judged on a sample of the
//! points, then counted on all), is fitted to its points by least squares,
//! and keeps the largest of its parts that hang together (points no further
//! than `link` apart): a platform's edge and the ballast beyond do not make
//! one plane because they happen to lie in it. Its points are taken out and
//! the next is looked for, until the largest left has fewer than
//! `min_points`. Deterministic: the same points give the same planes.

use std::collections::HashMap;

use serde_json::{Value, json};

use crate::registration::symmetric_eigen;

/// How planes are looked for.
#[derive(Clone, Debug)]
pub struct PlaneOptions {
    /// How far a point may lie from a plane to be on it [m].
    pub threshold: f64,
    /// How few points a plane may have.
    pub min_points: usize,
    /// How many planes at most.
    pub max_planes: usize,
    /// How far apart two points of one plane may lie and still hang together [m].
    pub link: f64,
    /// Candidates tried at most for one plane.
    pub iterations: usize,
    pub seed: u64,
}

impl Default for PlaneOptions {
    fn default() -> Self {
        PlaneOptions {
            threshold: 0.01,
            min_points: 100,
            max_planes: 8,
            link: 0.1,
            iterations: 1000,
            seed: 0x5eed,
        }
    }
}

impl PlaneOptions {
    /// From `{ threshold, minPoints, maxPlanes, link }`, each optional.
    pub fn from_json(v: &Value) -> Self {
        let d = PlaneOptions::default();
        let f = |k: &str, x: f64| v.get(k).and_then(Value::as_f64).filter(|x| x.is_finite() && *x > 0.0).unwrap_or(x);
        PlaneOptions {
            threshold: f("threshold", d.threshold),
            min_points: f("minPoints", d.min_points as f64) as usize,
            max_planes: (f("maxPlanes", d.max_planes as f64) as usize).min(64),
            link: f("link", d.link),
            iterations: d.iterations,
            seed: d.seed,
        }
    }
}

/// A plane found: n·p = d with n a unit normal, upward (or, upright, toward +E, then +N).
#[derive(Clone, Debug, PartialEq)]
pub struct Plane {
    pub normal: [f64; 3],
    pub d: f64,
    pub centroid: [f64; 3],
    pub count: usize,
    /// The root mean square of its points' distances [m].
    pub rms: f64,
    /// Its points' extent in it [m]: along its horizontal direction (its strike), then across that.
    pub extent: [f64; 2],
}

impl Plane {
    pub fn to_json(&self) -> Value {
        let n = rail_across_js::number;
        json!({
            "normal": self.normal.map(n), "d": n(self.d), "centroid": self.centroid.map(n),
            "count": self.count, "rms": n(self.rms), "extent": self.extent.map(n),
        })
    }
}

/// A small generator of its own (xorshift64*), so that the planes do not depend on a platform's.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn unit(a: [f64; 3]) -> Option<[f64; 3]> {
    let l = dot(a, a).sqrt();
    (l > 0.0 && l.is_finite()).then(|| a.map(|x| x / l))
}

/// The normal turned upward; upright (within half a degree), toward +E, then +N.
fn oriented(n: [f64; 3]) -> [f64; 3] {
    let flip = if n[2].abs() > LEVEL {
        n[2] < 0.0
    } else if n[0].abs() > LEVEL {
        n[0] < 0.0
    } else {
        n[1] < 0.0
    };
    if flip { n.map(|x| -x) } else { n }
}

/// The plane fitted to `idx` by least squares: its centroid and unit normal.
fn fit(points: &[[f64; 3]], idx: &[u32]) -> Option<([f64; 3], [f64; 3])> {
    if idx.len() < 3 {
        return None;
    }
    let k = idx.len() as f64;
    let mut c = [0.0; 3];
    for &i in idx {
        let p = points[i as usize];
        c = [c[0] + p[0], c[1] + p[1], c[2] + p[2]];
    }
    c = c.map(|x| x / k);
    let mut m = vec![vec![0.0; 3]; 3];
    for &i in idx {
        let q = sub(points[i as usize], c);
        for (r, row) in m.iter_mut().enumerate() {
            for (s, cell) in row.iter_mut().enumerate() {
                *cell += q[r] * q[s];
            }
        }
    }
    let (values, vectors) = symmetric_eigen(&m);
    let low = (0..3).min_by(|&a, &b| values[a].total_cmp(&values[b]))?;
    let n = unit([vectors[0][low], vectors[1][low], vectors[2][low]])?;
    Some((c, oriented(n)))
}

/// The points of `from` within `threshold` of the plane through `c` with normal `n`.
fn within(points: &[[f64; 3]], from: &[u32], c: [f64; 3], n: [f64; 3], threshold: f64) -> Vec<u32> {
    from.iter()
        .copied()
        .filter(|&i| dot(sub(points[i as usize], c), n).abs() <= threshold)
        .collect()
}

/// The largest part of `idx` whose points hang together: no further than `link` from the next.
fn largest_part(points: &[[f64; 3]], idx: &[u32], link: f64) -> Vec<u32> {
    let cell = |p: [f64; 3]| [(p[0] / link).floor() as i64, (p[1] / link).floor() as i64, (p[2] / link).floor() as i64];
    let mut cells: HashMap<[i64; 3], Vec<u32>> = HashMap::new();
    for &i in idx {
        cells.entry(cell(points[i as usize])).or_default().push(i);
    }
    // Cells next to each other hang together: a part is a set of touching cells.
    let mut part_of: HashMap<[i64; 3], usize> = HashMap::new();
    let mut sizes = Vec::new();
    let mut keys: Vec<[i64; 3]> = cells.keys().copied().collect();
    keys.sort_unstable();
    for start in keys {
        if part_of.contains_key(&start) {
            continue;
        }
        let id = sizes.len();
        let mut size = 0;
        let mut stack = vec![start];
        part_of.insert(start, id);
        while let Some(k) = stack.pop() {
            size += cells[&k].len();
            for dx in -1..=1 {
                for dy in -1..=1 {
                    for dz in -1..=1 {
                        let m = [k[0] + dx, k[1] + dy, k[2] + dz];
                        if cells.contains_key(&m) && !part_of.contains_key(&m) {
                            part_of.insert(m, id);
                            stack.push(m);
                        }
                    }
                }
            }
        }
        sizes.push(size);
    }
    let Some(best) = (0..sizes.len()).max_by_key(|&i| (sizes[i], std::cmp::Reverse(i))) else {
        return Vec::new();
    };
    idx.iter().copied().filter(|&i| part_of[&cell(points[i as usize])] == best).collect()
}

/// The planes of `points`, the largest first, and for each point the plane it is on (1, 2, …; 0 none).
pub fn detect_planes(points: &[[f64; 3]], o: &PlaneOptions) -> (Vec<Plane>, Vec<u8>) {
    let mut labels = vec![0u8; points.len()];
    let mut planes = Vec::new();
    let mut left: Vec<u32> = (0..points.len() as u32).filter(|&i| points[i as usize].iter().all(|x| x.is_finite())).collect();
    let mut rng = Random(o.seed | 1);
    const SAMPLE: usize = 4000;
    let min_points = o.min_points.max(3);
    while planes.len() < o.max_planes.min(255) && left.len() >= min_points {
        // The candidates are judged on a sample of what is left.
        let sample: Vec<u32> = if left.len() <= SAMPLE {
            left.clone()
        } else {
            (0..SAMPLE).map(|_| left[rng.below(left.len())]).collect()
        };
        let mut best: Option<(usize, [f64; 3], [f64; 3])> = None;
        let mut needed = o.iterations;
        let mut tried = 0;
        while tried < needed.min(o.iterations) {
            tried += 1;
            let (a, b, c) = (
                sample[rng.below(sample.len())],
                sample[rng.below(sample.len())],
                sample[rng.below(sample.len())],
            );
            let (pa, pb, pc) = (points[a as usize], points[b as usize], points[c as usize]);
            let Some(n) = unit(cross(sub(pb, pa), sub(pc, pa))) else { continue };
            // Three points nearly on a line span no plane worth trying.
            let span = dot(sub(pb, pa), sub(pb, pa)).max(dot(sub(pc, pa), sub(pc, pa)));
            if dot(cross(sub(pb, pa), sub(pc, pa)), cross(sub(pb, pa), sub(pc, pa))).sqrt() < 1e-3 * span {
                continue;
            }
            let count = sample.iter().filter(|&&i| dot(sub(points[i as usize], pa), n).abs() <= o.threshold).count();
            if best.is_none_or(|b| count > b.0) {
                best = Some((count, pa, n));
                // As many tries as it takes to draw three of its points once in a hundred.
                let w = count as f64 / sample.len() as f64;
                let p = 1.0 - w.powi(3);
                needed = if p <= 1e-12 { 0 } else { ((0.01f64).ln() / p.ln()).ceil().max(50.0) as usize };
            }
        }
        let Some((_, c0, n0)) = best else { break };
        // Its points among all that are left, the plane fitted to them, and again.
        let mut on = within(points, &left, c0, n0, o.threshold);
        let mut plane = None;
        for _ in 0..2 {
            let Some((c, n)) = fit(points, &on) else { break };
            plane = Some((c, n));
            on = within(points, &left, c, n, o.threshold);
        }
        let Some((_, _)) = plane else { break };
        on = largest_part(points, &on, o.link);
        if on.len() < min_points {
            break;
        }
        let Some((c, n)) = fit(points, &on) else { break };
        let k = on.len() as f64;
        let rms = (on.iter().map(|&i| dot(sub(points[i as usize], c), n).powi(2)).sum::<f64>() / k).sqrt();
        // Its strike: the horizontal in it; a plane all but level (under half a degree) is measured east and north.
        let h = cross([0.0, 0.0, 1.0], n);
        let strike = if dot(h, h).sqrt() < LEVEL {
            [1.0, 0.0, 0.0]
        } else {
            unit(h).map(oriented_strike).unwrap_or([1.0, 0.0, 0.0])
        };
        let dip = cross(n, strike);
        let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for &i in &on {
            let q = sub(points[i as usize], c);
            for (j, axis) in [strike, dip].into_iter().enumerate() {
                let t = dot(q, axis);
                lo[j] = lo[j].min(t);
                hi[j] = hi[j].max(t);
            }
        }
        let label = planes.len() as u8 + 1;
        for &i in &on {
            labels[i as usize] = label;
        }
        planes.push(Plane {
            normal: n,
            d: dot(n, c),
            centroid: c,
            count: on.len(),
            rms,
            extent: [hi[0] - lo[0], hi[1] - lo[1]],
        });
        left.retain(|&i| labels[i as usize] == 0);
    }
    (planes, labels)
}

/// How far from level a plane is measured east and north (the sine of half a degree).
const LEVEL: f64 = 0.0087;

/// A strike toward +E (or, north–south, +N).
fn oriented_strike(s: [f64; 3]) -> [f64; 3] {
    if s[0] < -1e-9 || (s[0].abs() <= 1e-9 && s[1] < 0.0) {
        s.map(|x| -x)
    } else {
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small generator for the scene.
    fn noise(r: &mut Random, size: f64) -> f64 {
        (r.next() as f64 / u64::MAX as f64 - 0.5) * 2.0 * size
    }

    /// A floor, a wall standing on it, a slope beside, a platform's top apart from the floor, and scattered points.
    fn scene() -> Vec<[f64; 3]> {
        let mut r = Random(7);
        let mut pts = Vec::new();
        for i in 0..60 {
            for j in 0..60 {
                pts.push([i as f64 * 0.05, j as f64 * 0.05, noise(&mut r, 0.003)]); // floor 3 × 3 m at z 0
            }
        }
        for i in 0..60 {
            for k in 1..30 {
                pts.push([i as f64 * 0.05, 3.0 + noise(&mut r, 0.003), k as f64 * 0.05]); // wall at y 3, 1.5 m high
            }
        }
        for i in 0..20 {
            for j in 0..20 {
                // a slope of 10 % rising toward +E, beside the floor
                let x = 3.5 + i as f64 * 0.05;
                pts.push([x, j as f64 * 0.05, 0.1 * (x - 3.5) + noise(&mut r, 0.003)]);
            }
        }
        for i in 0..20 {
            for j in 0..20 {
                pts.push([-3.0 + i as f64 * 0.05, j as f64 * 0.05, noise(&mut r, 0.003)]); // apart, in the floor's plane
            }
        }
        for _ in 0..300 {
            pts.push([noise(&mut r, 3.0), noise(&mut r, 3.0), 0.5 + noise(&mut r, 0.4)]);
        }
        pts
    }

    #[test]
    fn finds_the_floor_the_wall_and_the_slope_largest_first() {
        let pts = scene();
        let (planes, labels) = detect_planes(
            &pts,
            &PlaneOptions {
                min_points: 150,
                ..PlaneOptions::default()
            },
        );
        assert!(planes.len() >= 3, "{planes:?}");
        let floor = &planes[0];
        assert!(floor.normal[2] > 0.9999, "{floor:?}");
        assert!(floor.d.abs() < 0.002 && floor.rms < 0.003);
        // The part apart from it is not its: it keeps the floor's 3 600 points, about.
        assert!((3500..=3700).contains(&floor.count), "{}", floor.count);
        assert!(
            (floor.extent[0] - 2.95).abs() < 0.05 && (floor.extent[1] - 2.95).abs() < 0.05,
            "{:?}",
            floor.extent
        );
        let wall = &planes[1];
        // Upright, its normal toward +N: not turned by the noise's sign.
        assert!(wall.normal[1] > 0.9999 && wall.normal[2].abs() < 1e-3, "{wall:?}");
        assert!((wall.d - 3.0).abs() < 0.003);
        // The slope: 10 %, its normal leaning west, as it rises to the east.
        let slope = planes.iter().find(|p| p.normal[2] < 0.999 && p.normal[2] > 0.99).expect("the slope");
        assert!(((-slope.normal[0] / slope.normal[2]) - 0.1).abs() < 0.005, "{slope:?}");
        assert_eq!(labels.len(), pts.len());
        assert_eq!(labels.iter().filter(|&&l| l == 1).count(), floor.count);
        // The same points, the same planes.
        assert_eq!(
            detect_planes(
                &pts,
                &PlaneOptions {
                    min_points: 150,
                    ..PlaneOptions::default()
                }
            )
            .0,
            planes
        );
    }

    #[test]
    fn finds_nothing_in_too_few_or_scattered_points() {
        let mut r = Random(3);
        let scattered: Vec<[f64; 3]> = (0..500).map(|_| [noise(&mut r, 2.0), noise(&mut r, 2.0), noise(&mut r, 2.0)]).collect();
        assert!(detect_planes(&scattered, &PlaneOptions::default()).0.is_empty());
        assert!(detect_planes(&scattered[..10], &PlaneOptions::default()).0.is_empty());
        assert!(detect_planes(&[], &PlaneOptions::default()).0.is_empty());
    }
}
