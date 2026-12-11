// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The container's compressed clouds (`draco.rs`): a LAZ file into Draco
//! parts and back — positions to the millimetre, intensity and colour on a
//! byte, the parts split where asked, each carrying its layout.
#![cfg(feature = "draco")]

use std::io::Cursor;

use draco_core::decoder_buffer::DecoderBuffer;
use draco_core::point_cloud::PointCloud;
use draco_core::point_cloud_decoder::PointCloudDecoder;
use rail_across_pointcloud::draco::{DRACO_UNIT, DracoLayout, DracoPart, decode_part, encode_cloud};
use rail_across_pointcloud::export::ExportWriter;
use rail_across_pointcloud::import::{Header, read_cloud_header, read_cloud_points};
use rail_across_pointcloud::las::read_las_header;
use rail_across_pointcloud::source::BytesSource;
use rail_across_pointcloud::{Batch, ReadOptions};

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/pointcloud/test/fixtures/e57/");

/// The points of a file: x, y, z, intensity, red, green, blue.
fn points(source: &BytesSource, header: &Header) -> Vec<[f64; 7]> {
    let mut out = Vec::new();
    read_cloud_points(source, header, ReadOptions::default(), &mut |b: Batch| {
        for k in 0..b.count {
            let c = |v: &Option<Vec<u16>>| v.as_ref().map_or(0.0, |v| f64::from(v[k]));
            out.push([b.x[k], b.y[k], b.z[k], f64::from(b.intensity[k]), c(&b.red), c(&b.green), c(&b.blue)]);
        }
        Ok(())
    })
    .unwrap();
    out
}

/// An E57 fixture as a LAZ file of every point (what an export file of it holds, unthinned).
fn laz_of(name: &str) -> Vec<u8> {
    let source = BytesSource(std::fs::read(format!("{FIXTURES}{name}")).unwrap());
    let header = read_cloud_header(&source).unwrap();
    let mut out = Cursor::new(Vec::new());
    let mut w = ExportWriter::points(header.rgb(), &mut out, None, 1 << 30).unwrap();
    read_cloud_points(&source, &header, ReadOptions::default(), &mut |b: Batch| {
        use rail_across_pointcloud::export::PointSink;
        for k in 0..b.count {
            w.add(&b, k, b.x[k], b.y[k], b.z[k]);
        }
        Ok(())
    })
    .unwrap();
    w.finish().unwrap();
    out.into_inner()
}

fn encode(laz: &[u8], part_points: usize) -> (Vec<DracoPart>, DracoLayout) {
    let source = BytesSource(laz.to_vec());
    let header = read_las_header(&source).unwrap();
    let mut parts = Vec::new();
    let mut heard = 0;
    let layout = encode_cloud(
        &source,
        &header,
        part_points,
        &mut |p| {
            parts.push(p);
            Ok(())
        },
        &mut |n| heard = n,
    )
    .unwrap();
    assert_eq!(heard, header.point_count, "the progress ends at every point");
    (parts, layout)
}

/// Points sorted, so that two sets can be compared whatever order the kd-tree gave them.
fn sorted(mut p: Vec<[f64; 7]>) -> Vec<[f64; 7]> {
    p.sort_by(|a, b| a.partial_cmp(b).unwrap());
    p
}

#[test]
fn a_cloud_comes_back_to_the_millimetre_with_intensity_and_colour_on_a_byte() {
    for name in ["color_rgb.e57", "scaled_pose.e57", "spherical_two_scans.e57"] {
        let laz = laz_of(name);
        let source = BytesSource(laz.clone());
        let header = read_cloud_header(&source).unwrap();
        let want = points(&source, &header);
        let (parts, layout) = encode(&laz, 4_000_000);
        assert_eq!(parts.len(), 1, "{name}");
        assert_eq!(parts[0].points, want.len() as u64);
        assert_eq!(layout.unit, DRACO_UNIT);
        assert_eq!(layout.rgb, header.rgb());
        let Header::Las(h) = &header else { unreachable!() };
        assert_eq!(layout.origin, [h.min[0].floor(), h.min[1].floor(), h.min[2].floor()]);

        let got = decode_part(&parts[0].bytes, &layout).unwrap();
        assert_eq!(got.count, want.len());
        let mut back = Vec::new();
        for k in 0..got.count {
            let c = |v: &Option<Vec<u16>>| v.as_ref().map_or(0.0, |v| f64::from(v[k]));
            back.push([
                got.x[k],
                got.y[k],
                got.z[k],
                f64::from(got.intensity[k]),
                c(&got.red),
                c(&got.green),
                c(&got.blue),
            ]);
        }
        // What the export keeps, rounded as Draco keeps it.
        let mm = |v: f64, o: f64| ((v - o) / DRACO_UNIT).round() * DRACO_UNIT + o;
        let byte = |v: f64, s: u32| f64::from(((v as u16) >> s) << s);
        let expected: Vec<[f64; 7]> = want
            .iter()
            .map(|p| {
                let c = |v: f64| if layout.rgb { byte(v, layout.color_shift) } else { 0.0 };
                [
                    mm(p[0], layout.origin[0]),
                    mm(p[1], layout.origin[1]),
                    mm(p[2], layout.origin[2]),
                    byte(p[3], layout.intensity_shift),
                    c(p[4]),
                    c(p[5]),
                    c(p[6]),
                ]
            })
            .collect();
        let (back, expected) = (sorted(back), sorted(expected));
        for (g, w) in back.iter().zip(&expected) {
            for a in 0..3 {
                assert!((g[a] - w[a]).abs() < 1e-6, "{name}: {g:?} {w:?}");
            }
            assert_eq!(g[3..], w[3..], "{name}");
        }
    }
}

#[test]
fn a_cloud_is_split_into_parts_of_at_most_the_points_asked_each_with_its_layout() {
    let laz = laz_of("spherical_two_scans.e57");
    let total = points(&BytesSource(laz.clone()), &read_cloud_header(&BytesSource(laz.clone())).unwrap()).len();
    let (parts, layout) = encode(&laz, 1000);
    assert_eq!(parts.len(), total.div_ceil(1000));
    assert!(parts.iter().all(|p| p.points <= 1000));
    assert_eq!(parts.iter().map(|p| p.points).sum::<u64>(), total as u64);
    let decoded: usize = parts.iter().map(|p| decode_part(&p.bytes, &layout).unwrap().count).sum();
    assert_eq!(decoded, total);
    // Each part says where it lies, for a decoder that has only the part.
    let mut pc = PointCloud::new();
    PointCloudDecoder::new().decode(&mut DecoderBuffer::new(&parts[1].bytes), &mut pc).unwrap();
    let m = pc.metadata().unwrap().metadata();
    assert_eq!(m.get_f64_array("origin").unwrap(), layout.origin.to_vec());
    assert_eq!(m.get_f64("unit"), Some(DRACO_UNIT));
    assert_eq!(m.get_i32("intensityShift"), Some(layout.intensity_shift as i32));
    assert_eq!(m.get_string("generator"), Some("Rail-Across-Suite"));
    assert_eq!(DracoLayout::from_json(&layout.to_json()), Some(layout));
}

#[test]
fn a_layout_that_is_not_one_is_refused() {
    use serde_json::json;
    for v in [
        json!({}),
        json!({ "origin": [0, 0], "unit": 0.001, "intensityShift": 0, "colorShift": 8, "rgb": false }),
        json!({ "origin": [0, 0, 0], "unit": 0, "intensityShift": 0, "colorShift": 8, "rgb": false }),
        json!({ "origin": [0, 0, 0], "unit": 0.001, "intensityShift": 9, "colorShift": 8, "rgb": false }),
    ] {
        assert_eq!(DracoLayout::from_json(&v), None, "{v}");
    }
    assert!(
        decode_part(
            b"not draco",
            &DracoLayout::from_json(&json!({ "origin": [0, 0, 0], "unit": 0.001, "intensityShift": 0, "colorShift": 8, "rgb": false })).unwrap()
        )
        .is_err()
    );
}
