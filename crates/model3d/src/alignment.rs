// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A track's alignment as IFC 4.3 states it (`IfcAlignment`): the horizontal
//! segments — one per element, straight, arc, clothoid or Bloss curve —, the
//! vertical ones from the tangent polygon — constant gradients and the
//! parabolic vertical curves between them —, and the cant, each closed by a
//! segment of no length as IFC 4.3 wants it.
//!
//! IFC's conventions: directions anticlockwise from the x axis (east) in
//! radians, a radius positive where the curve turns anticlockwise — left in
//! plan, a sag in the profile —, 0 for none; the cant as the heights of the
//! left and right rail over the axis' gradient [m].

use rail_across_geom::cant::{cant_ends, curved_ramp};
use rail_across_geom::coords::transform_grid_bearing;
use rail_across_geom::kind::{is_arc, is_transition};
use rail_across_track::heights::tangent_length;
use rail_across_track::platforms::{element_stations, point_on_element};
use serde_json::Value;

use crate::frame::Frame;

#[derive(Clone, Debug, PartialEq)]
pub struct Horizontal {
    pub start: [f64; 2],
    pub direction: f64,
    pub start_radius: f64,
    pub end_radius: f64,
    pub length: f64,
    pub kind: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Vertical {
    pub start: f64,
    pub length: f64,
    pub height: f64,
    pub start_gradient: f64,
    pub end_gradient: f64,
    pub radius: Option<f64>,
    pub kind: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cant {
    pub start: f64,
    pub length: f64,
    pub left: (f64, f64),
    pub right: (f64, f64),
    pub kind: &'static str,
}

#[derive(Clone, Debug, Default)]
pub struct Alignment {
    pub horizontal: Vec<Horizontal>,
    pub vertical: Vec<Vertical>,
    pub cant: Vec<Cant>,
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64).filter(|x| x.is_finite())
}

/// IFC's radius of one of ours (signed, + right; absent or 0 a straight).
fn ifc_radius(r: Option<f64>) -> f64 {
    match r {
        Some(r) if r != 0.0 => -r,
        _ => 0.0,
    }
}

/// The alignment of `track` in the plane frame `frame`; None where the track has no plane or elements.
pub fn alignment(track: &Value, frame: &Frame) -> Option<Alignment> {
    let epsg = num(track, "epsg")? as i64;
    let to = frame.epsg()?;
    let els = track.get("elements").and_then(Value::as_array)?;
    if els.is_empty() {
        return None;
    }
    let mut out = Alignment::default();
    let place = |e: f64, n: f64, bearing: f64| -> Option<([f64; 2], f64)> {
        let (p, _) = frame.place(e, n, 0.0, epsg)?;
        let b = if epsg == to {
            bearing
        } else {
            transform_grid_bearing(e, n, bearing, epsg, to).ok()?
        };
        Some(([p[0], p[1]], (90.0 - b).to_radians()))
    };
    for el in els {
        let (start, _) = point_on_element(el, epsg, 0.0)?;
        let bearing = num(el, "bearing")?;
        let (p, direction) = place(start.e, start.n, bearing)?;
        let length = num(el, "length").unwrap_or(0.0);
        let (kind, r1, r2) = if is_transition(el) {
            let bloss = el.get("transitionType").and_then(Value::as_str) == Some("bloss");
            (
                if bloss { "BLOSSCURVE" } else { "CLOTHOID" },
                ifc_radius(num(el, "r1")),
                ifc_radius(num(el, "r2")),
            )
        } else if is_arc(el) && num(el, "radius").is_some() {
            let r = ifc_radius(num(el, "radius"));
            ("CIRCULARARC", r, r)
        } else {
            ("LINE", 0.0, 0.0)
        };
        out.horizontal.push(Horizontal {
            start: p,
            direction,
            start_radius: r1,
            end_radius: r2,
            length,
            kind,
        });
    }
    let last = els.last()?;
    let (end, bearing) = point_on_element(last, epsg, num(last, "length").unwrap_or(0.0))?;
    let (p, direction) = place(end.e, end.n, bearing)?;
    out.horizontal.push(Horizontal {
        start: p,
        direction,
        start_radius: 0.0,
        end_radius: 0.0,
        length: 0.0,
        kind: "LINE",
    });

    // The gradient: the tangent polygon with its vertical curves.
    let pts = track.get("heights").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let at = |i: usize| (num(&pts[i], "station").unwrap_or(0.0), num(&pts[i], "z").unwrap_or(0.0));
    if pts.len() >= 2 {
        let n = pts.len();
        let tangent: Vec<f64> = (0..n)
            .map(|i| if i == 0 || i == n - 1 { 0.0 } else { tangent_length(pts, i).unwrap_or(0.0) })
            .collect();
        let grade: Vec<f64> = (0..n - 1)
            .map(|i| {
                let ((s0, z0), (s1, z1)) = (at(i), at(i + 1));
                if s1 > s0 { (z1 - z0) / (s1 - s0) } else { 0.0 }
            })
            .collect();
        let origin_z = frame.height(0.0, 1.0);
        for i in 0..n - 1 {
            let ((s0, z0), (s1, _)) = (at(i), at(i + 1));
            let (a, b) = (s0 + tangent[i], s1 - tangent[i + 1]);
            if b - a > 1e-9 {
                out.vertical.push(Vertical {
                    start: a,
                    length: b - a,
                    height: z0 + grade[i] * (a - s0) + origin_z,
                    start_gradient: grade[i],
                    end_gradient: grade[i],
                    radius: None,
                    kind: "CONSTANTGRADIENT",
                });
            }
            let t = tangent[i + 1];
            if i + 1 < n - 1 && t > 0.0 {
                let (g1, g2) = (grade[i], grade[i + 1]);
                let rv = num(&pts[i + 1], "rv").unwrap_or(0.0).abs();
                let (s, z) = at(i + 1);
                out.vertical.push(Vertical {
                    start: s - t,
                    length: 2.0 * t,
                    height: z - g1 * t + origin_z,
                    start_gradient: g1,
                    end_gradient: g2,
                    radius: Some(if g2 >= g1 { rv } else { -rv }),
                    kind: "PARABOLICARC",
                });
            }
        }
        let (s, z) = at(n - 1);
        let g = grade[n - 2];
        out.vertical.push(Vertical {
            start: s,
            length: 0.0,
            height: z + origin_z,
            start_gradient: g,
            end_gradient: g,
            radius: None,
            kind: "CONSTANTGRADIENT",
        });
    }

    // The cant, element by element.
    let rows = element_stations(track);
    let lift = |c: f64| (c.max(0.0) / 1000.0, (-c).max(0.0) / 1000.0);
    let mut any = false;
    for &(i, start, end) in &rows {
        let (c1, c2) = cant_ends(els, i);
        any |= c1 != 0.0 || c2 != 0.0;
        let ((l1, r1), (l2, r2)) = (lift(c1), lift(c2));
        let kind = if c1 == c2 {
            "CONSTANTCANT"
        } else if curved_ramp(&els[i]) {
            "BLOSSCURVE"
        } else {
            "LINEARTRANSITION"
        };
        out.cant.push(Cant {
            start,
            length: end - start,
            left: (l1, l2),
            right: (r1, r2),
            kind,
        });
    }
    if any {
        let (i, _, end) = rows[rows.len() - 1];
        let c = cant_ends(els, i).1;
        let (l, r) = lift(c);
        out.cant.push(Cant {
            start: end,
            length: 0.0,
            left: (l, l),
            right: (r, r),
            kind: "CONSTANTCANT",
        });
    } else {
        out.cant.clear();
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rail_across_geom::element::Utm;
    use rail_across_geom::factory::{arc_element, straight_element};
    use rail_across_js::Object;
    use serde_json::json;

    #[test]
    fn a_straight_and_a_right_arc_with_a_vertical_curve() {
        let p = |e: f64, n: f64| Utm { e, n, zone: 25832 };
        let none = Object::new();
        let a = straight_element(p(690_000.0, 5_710_000.0), p(690_100.0, 5_710_000.0), &none).unwrap();
        // Going east, an arc of R 500 to the right.
        let t = 50.0_f64 / 500.0;
        let end = p(690_100.0 + 500.0 * t.sin(), 5_710_000.0 - 500.0 * (1.0 - t.cos()));
        let b = arc_element(p(690_100.0, 5_710_000.0), end, 500.0, &none).unwrap();
        let track = json!({
            "id": "t", "epsg": 25832, "elements": [a, b],
            "heights": [{ "station": 0, "z": 100 }, { "station": 80, "z": 100.8, "rv": 4000 }, { "station": 150, "z": 100.1 }],
        });
        let frame = Frame::Plane {
            epsg: 25832,
            origin: [690_000.0, 5_710_000.0, 0.0],
        };
        let al = alignment(&track, &frame).unwrap();
        assert_eq!(al.horizontal.len(), 3);
        assert_eq!(al.horizontal[0].kind, "LINE");
        assert!(al.horizontal[0].direction.abs() < 1e-9, "east is 0: {}", al.horizontal[0].direction);
        assert_eq!(al.horizontal[1].kind, "CIRCULARARC");
        assert_eq!(al.horizontal[1].start_radius, -500.0, "a right turn is clockwise");
        assert!((al.horizontal[1].start[0] - 100.0).abs() < 1e-6);
        assert_eq!(al.horizontal[2].length, 0.0);
        // 1 % up, then 1 % down: a crest of R 4000, its tangents 40 m either side.
        let v = &al.vertical;
        assert_eq!(
            v.iter().map(|s| s.kind).collect::<Vec<_>>(),
            ["CONSTANTGRADIENT", "PARABOLICARC", "CONSTANTGRADIENT", "CONSTANTGRADIENT"]
        );
        assert!((v[0].length - 40.0).abs() < 1e-9);
        assert!((v[1].start - 40.0).abs() < 1e-9 && (v[1].length - 80.0).abs() < 1e-9);
        assert_eq!(v[1].radius, Some(-4000.0), "a crest is clockwise");
        assert!((v[1].height - 100.4).abs() < 1e-9);
        assert!(al.cant.is_empty(), "no cant stated: no cant layout");
    }
}
