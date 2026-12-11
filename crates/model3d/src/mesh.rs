// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Triangle meshes: a profile swept along a run of rings, its ends closed; a
//! box; a thin tube along a polyline. What the map draws and IFC's
//! `IfcTriangulatedFaceSet` holds.

#[derive(Clone, Debug, Default)]
pub struct Mesh {
    pub positions: Vec<[f64; 3]>,
    pub triangles: Vec<[u32; 3]>,
}

impl Mesh {
    pub fn is_empty(&self) -> bool {
        self.triangles.is_empty()
    }

    /// `other` added to this mesh.
    pub fn append(&mut self, other: &Mesh) {
        let base = self.positions.len() as u32;
        self.positions.extend_from_slice(&other.positions);
        self.triangles.extend(other.triangles.iter().map(|t| [t[0] + base, t[1] + base, t[2] + base]));
    }

    /// A body swept through `rings` — each the same profile at a station, as
    /// many points in the same order, the closing point not repeated —, each
    /// ring joined to the next, the first and last closed by the profile
    /// `profile` (2D, the rings' points in its order) triangulated.
    pub fn sweep(rings: &[Vec<[f64; 3]>], profile: &[[f64; 2]]) -> Mesh {
        let mut m = Mesh::default();
        let n = profile.len();
        if rings.len() < 2 || n < 3 || rings.iter().any(|r| r.len() != n) {
            return m;
        }
        // The profile anticlockwise, so that the walls face out.
        let flip = signed_area(profile) < 0.0;
        for r in rings {
            m.positions.extend_from_slice(r);
        }
        for i in 0..rings.len() - 1 {
            let (a, b) = ((i * n) as u32, ((i + 1) * n) as u32);
            for j in 0..n as u32 {
                let k = (j + 1) % n as u32;
                let (q0, q1, q2, q3) = (a + j, a + k, b + k, b + j);
                if flip {
                    m.triangles.push([q0, q2, q1]);
                    m.triangles.push([q0, q3, q2]);
                } else {
                    m.triangles.push([q0, q1, q2]);
                    m.triangles.push([q0, q2, q3]);
                }
            }
        }
        let caps = triangulate(profile);
        let last = ((rings.len() - 1) * n) as u32;
        for [a, b, c] in caps {
            let (a, b, c) = (a as u32, b as u32, c as u32);
            // The first end looks back, the last one ahead.
            if flip {
                m.triangles.push([a, b, c]);
                m.triangles.push([last + a, last + c, last + b]);
            } else {
                m.triangles.push([a, c, b]);
                m.triangles.push([last + a, last + b, last + c]);
            }
        }
        m
    }

    /// A box between `lo` and `hi` in its own axes (x along, y left, z up).
    pub fn cuboid(lo: [f64; 3], hi: [f64; 3]) -> Mesh {
        let p = |x: usize, y: usize, z: usize| {
            [
                if x == 0 { lo[0] } else { hi[0] },
                if y == 0 { lo[1] } else { hi[1] },
                if z == 0 { lo[2] } else { hi[2] },
            ]
        };
        let positions = vec![p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0), p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)];
        let triangles = vec![
            [0, 2, 1],
            [0, 3, 2], // bottom
            [4, 5, 6],
            [4, 6, 7], // top
            [0, 1, 5],
            [0, 5, 4], // y = lo
            [1, 2, 6],
            [1, 6, 5], // x = hi
            [2, 3, 7],
            [2, 7, 6], // y = hi
            [3, 0, 4],
            [3, 4, 7], // x = lo
        ];
        Mesh { positions, triangles }
    }

    /// This mesh carried into a frame: a point (x, y, z) of it goes to
    /// `at + k·(x·ax + y·ay + z·az)`.
    pub fn placed(&self, at: [f64; 3], axes: [[f64; 3]; 3], k: f64) -> Mesh {
        let positions = self
            .positions
            .iter()
            .map(|p| {
                let mut q = at;
                for (i, q) in q.iter_mut().enumerate() {
                    *q += k * (p[0] * axes[0][i] + p[1] * axes[1][i] + p[2] * axes[2][i]);
                }
                q
            })
            .collect();
        Mesh {
            positions,
            triangles: self.triangles.clone(),
        }
    }

    /// A square tube of width `w` through `points`, its square upright.
    pub fn tube(points: &[[f64; 3]], w: f64) -> Mesh {
        if points.len() < 2 {
            return Mesh::default();
        }
        let h = w / 2.0;
        let mut rings = Vec::with_capacity(points.len());
        for (i, p) in points.iter().enumerate() {
            let (a, b) = if i + 1 < points.len() { (p, &points[i + 1]) } else { (&points[i - 1], p) };
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let len = dx.hypot(dy).max(1e-9);
            let (lx, ly) = (-dy / len * h, dx / len * h);
            rings.push(vec![
                [p[0] - lx, p[1] - ly, p[2] - h],
                [p[0] + lx, p[1] + ly, p[2] - h],
                [p[0] + lx, p[1] + ly, p[2] + h],
                [p[0] - lx, p[1] - ly, p[2] + h],
            ]);
        }
        Mesh::sweep(&rings, &[[-h, -h], [h, -h], [h, h], [-h, h]])
    }
}

/// Twice the signed area of a polygon, anticlockwise positive.
pub fn signed_area(p: &[[f64; 2]]) -> f64 {
    (0..p.len())
        .map(|i| {
            let (a, b) = (p[i], p[(i + 1) % p.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum()
}

/// A simple polygon cut into triangles by its ears, each as three of its
/// indices, anticlockwise as the polygon is given turned so.
pub fn triangulate(p: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = (0..p.len()).collect();
    if signed_area(p) < 0.0 {
        idx.reverse();
    }
    let cross = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let inside = |q: [f64; 2], a: [f64; 2], b: [f64; 2], c: [f64; 2]| cross(a, b, q) >= 0.0 && cross(b, c, q) >= 0.0 && cross(c, a, q) >= 0.0;
    let mut out = Vec::new();
    let mut guard = 0;
    while idx.len() > 3 && guard < 10_000 {
        guard += 1;
        let n = idx.len();
        let mut cut = false;
        for i in 0..n {
            let (ia, ib, ic) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            if cross(a, b, c) <= 1e-12 {
                continue;
            }
            let blocked = idx
                .iter()
                .any(|&j| j != ia && j != ib && j != ic && p[j] != a && p[j] != b && p[j] != c && inside(p[j], a, b, c));
            if blocked {
                continue;
            }
            out.push([ia, ib, ic]);
            idx.remove(i);
            cut = true;
            break;
        }
        if !cut {
            // Degenerate (collinear points): a fan closes what is left.
            for i in 1..idx.len() - 1 {
                out.push([idx[0], idx[i], idx[i + 1]]);
            }
            return out;
        }
    }
    if idx.len() == 3 {
        out.push([idx[0], idx[1], idx[2]]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_i_profile_is_cut_into_its_ears() {
        // A rail's outline: head, web, foot — not convex, a fan from its middle would leave it.
        let p = [
            [-3.0, 0.0],
            [3.0, 0.0],
            [3.0, -2.0],
            [1.0, -2.0],
            [1.0, -6.0],
            [4.0, -6.0],
            [4.0, -8.0],
            [-4.0, -8.0],
            [-4.0, -6.0],
            [-1.0, -6.0],
            [-1.0, -2.0],
            [-3.0, -2.0],
        ];
        let t = triangulate(&p);
        assert_eq!(t.len(), p.len() - 2);
        let area: f64 = t.iter().map(|[a, b, c]| signed_area(&[p[*a], p[*b], p[*c]]) / 2.0).sum();
        assert!((area - (12.0 + 8.0 + 16.0)).abs() < 1e-9, "{area}");
    }

    #[test]
    fn a_sweep_is_closed() {
        let profile = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
        let ring = |x: f64| profile.iter().map(|p| [x, p[0], p[1]]).collect::<Vec<_>>();
        let m = Mesh::sweep(&[ring(0.0), ring(1.0), ring(2.0)], &profile);
        assert_eq!(m.positions.len(), 12);
        // 2 × 4 walls of two triangles, two caps of two.
        assert_eq!(m.triangles.len(), 16 + 4);
        // Every edge is shared by two triangles: the body is closed.
        let mut edges = std::collections::HashMap::new();
        for t in &m.triangles {
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                *edges.entry((a.min(b), a.max(b))).or_insert(0) += 1;
            }
        }
        assert!(edges.values().all(|&n| n == 2));
    }
}
