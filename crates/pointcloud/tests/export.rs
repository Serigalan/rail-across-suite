// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The export file (`export.rs`): thinned to one point per 5 mm voxel, the
//! records of a LAS/LAZ file kept byte for byte with its VLRs and EVLRs, E57
//! written as LAS 1.4 on a 0.1 mm grid — read back with the crate's own reader.

use std::collections::HashSet;
use std::io::Cursor;

use rail_across_pointcloud::export::{EXPORT_VOXEL, ExportSummary, ExportWriter, PointSink};
use rail_across_pointcloud::import::{Header, MemoryWriter, Writer, import_levels_with, read_cloud_header, read_cloud_points};
use rail_across_pointcloud::las::read_las_header;
use rail_across_pointcloud::source::BytesSource;
use rail_across_pointcloud::{Batch, ReadOptions};

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/pointcloud/test/fixtures/e57/");

/// One point of a test file: place [m], intensity, return number, GPS time.
#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
    z: f64,
    i: u16,
    ret: u8,
    t: f64,
}

const SCALE: f64 = 0.001;
const OFFSET: [f64; 3] = [700_000.0, 5_600_000.0, 0.0];

fn vlr_bytes(user: &[u8], id: u16, body: &[u8]) -> Vec<u8> {
    let mut v = vec![0u8; 54];
    v[2..2 + user.len()].copy_from_slice(user);
    v[18..20].copy_from_slice(&id.to_le_bytes());
    v[20..22].copy_from_slice(&(body.len() as u16).to_le_bytes());
    v.extend_from_slice(body);
    v
}

fn record(p: &Pt, format: u8, extra: &[u8]) -> Vec<u8> {
    let mut r = Vec::new();
    for (v, o) in [p.x, p.y, p.z].into_iter().zip(OFFSET) {
        r.extend(((((v - o) / SCALE).round()) as i32).to_le_bytes());
    }
    r.extend(p.i.to_le_bytes());
    if format == 1 {
        // returns, class, scan angle, user data, point source, GPS time
        r.extend([p.ret | (3 << 3), 2, 0, 0]);
        r.extend(7u16.to_le_bytes());
        r.extend(p.t.to_le_bytes());
    } else {
        r.extend([p.ret | (3 << 4), 0, 2, 0]);
        r.extend(0i16.to_le_bytes());
        r.extend(7u16.to_le_bytes());
        r.extend(p.t.to_le_bytes());
    }
    r.extend_from_slice(extra);
    r
}

/// A LAS file: 1.2 format 1, or 1.4 format 6 with two extra bytes and an EVLR.
fn las(points: &[Pt], v14: bool) -> (Vec<u8>, Vec<Vec<u8>>, Vec<u8>) {
    let (format, header_size, extra): (u8, usize, &[u8]) = if v14 { (6, 375, &[0xAB, 0xCD]) } else { (1, 227, &[]) };
    let records: Vec<Vec<u8>> = points.iter().map(|p| record(p, format, extra)).collect();
    let len = records[0].len();
    let vlr = vlr_bytes(b"RailAcrossTest", 4711, b"a VLR to keep");
    let mut h = vec![0u8; header_size];
    h[..4].copy_from_slice(b"LASF");
    h[24] = 1;
    h[25] = if v14 { 4 } else { 2 };
    h[94..96].copy_from_slice(&(header_size as u16).to_le_bytes());
    h[96..100].copy_from_slice(&((header_size + vlr.len()) as u32).to_le_bytes());
    h[100..104].copy_from_slice(&1u32.to_le_bytes());
    h[104] = format;
    h[105..107].copy_from_slice(&(len as u16).to_le_bytes());
    h[107..111].copy_from_slice(&(if v14 { 0 } else { points.len() as u32 }).to_le_bytes());
    for a in 0..3 {
        h[131 + 8 * a..139 + 8 * a].copy_from_slice(&SCALE.to_le_bytes());
        h[155 + 8 * a..163 + 8 * a].copy_from_slice(&OFFSET[a].to_le_bytes());
    }
    let mut file = h;
    file.extend(&vlr);
    for r in &records {
        file.extend(r);
    }
    let mut evlr = Vec::new();
    if v14 {
        evlr = vec![0u8; 60];
        evlr[2..16].copy_from_slice(b"RailAcrossTest");
        evlr[18..20].copy_from_slice(&4712u16.to_le_bytes());
        let body = b"an EVLR to keep, after the points";
        evlr[20..28].copy_from_slice(&(body.len() as u64).to_le_bytes());
        evlr.extend_from_slice(body);
        let at = file.len() as u64;
        file[235..243].copy_from_slice(&at.to_le_bytes());
        file[243..247].copy_from_slice(&1u32.to_le_bytes());
        file[247..255].copy_from_slice(&(points.len() as u64).to_le_bytes());
        file.extend(&evlr);
    }
    (file, records, evlr)
}

/// Points along a line, three within each 5 mm voxel (1 mm apart) and one
/// in the next voxel: the first of each voxel is the one to keep.
fn sample() -> (Vec<Pt>, Vec<usize>) {
    let mut pts = Vec::new();
    let mut keep = Vec::new();
    for n in 0..400 {
        let base = 700_010.0 + n as f64 * 0.010;
        for d in 0..3 {
            if d == 0 {
                keep.push(pts.len());
            }
            pts.push(Pt {
                x: base + 0.0002 + d as f64 * 0.001,
                y: 5_600_020.000_2,
                z: 101.0002,
                i: (n * 3 + d) as u16,
                ret: 1 + (d as u8 % 2),
                t: 1000.0 + (n * 3 + d) as f64 * 1e-5,
            });
        }
    }
    (pts, keep)
}

/// The export of a file through the import, with level 1 beside it.
fn export(file: &[u8], idle: Option<u64>) -> (Vec<u8>, ExportSummary) {
    let source = BytesSource(file.to_vec());
    let header = read_cloud_header(&source).unwrap();
    let mut out = Cursor::new(Vec::new());
    let summary = {
        let mut writer = match &header {
            Header::Las(h) => ExportWriter::las(&source, h, &mut out, Some(EXPORT_VOXEL), idle.unwrap_or(2_000_000)).unwrap(),
            Header::E57(h) => ExportWriter::e57(h.rgb, &mut out, Some(EXPORT_VOXEL), idle.unwrap_or(2_000_000)).unwrap(),
        };
        let mut tiles = MemoryWriter::default();
        import_levels_with(
            &source,
            &header,
            None,
            vec![&mut tiles as &mut dyn Writer],
            &[1],
            idle,
            None,
            None,
            Some(&mut writer as &mut dyn PointSink),
        )
        .unwrap();
        writer.finish().unwrap()
    };
    (out.into_inner(), summary)
}

/// Every record of a LAS/LAZ file, decompressed.
fn records_of(file: &[u8]) -> Vec<Vec<u8>> {
    let source = BytesSource(file.to_vec());
    let header = read_las_header(&source).unwrap();
    let len = header.point_length;
    let mut out = Vec::new();
    read_cloud_points(&source, &Header::Las(header), ReadOptions::default(), &mut |b: Batch| {
        let raw = b.raw.unwrap();
        out.extend(raw.chunks_exact(len).take(b.count).map(<[u8]>::to_vec));
        Ok(())
    })
    .unwrap();
    out
}

fn f64_at(b: &[u8], at: usize) -> f64 {
    f64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

#[test]
fn las_1_2_keeps_the_first_record_of_each_voxel_unchanged() {
    let (pts, keep) = sample();
    let (file, records, _) = las(&pts, false);
    let (out, summary) = export(&file, None);

    assert_eq!(summary.points, keep.len() as u64);
    assert_eq!(summary.bytes, out.len() as u64);
    assert_eq!(summary.point_format, 1);
    let header = read_las_header(&BytesSource(out.clone())).unwrap();
    assert!(header.compressed);
    assert_eq!(header.version, "1.2");
    assert_eq!(header.point_format, 1);
    assert_eq!(header.point_count, keep.len() as u64);
    assert_eq!(header.scale, [SCALE; 3]);
    assert_eq!(header.offset, OFFSET);
    // GPS time, returns, classification: the records as the file holds them.
    let expected: Vec<Vec<u8>> = keep.iter().map(|&k| records[k].clone()).collect();
    assert_eq!(records_of(&out), expected);
    // Only first returns are kept here (d = 0).
    assert_eq!(u32::from_le_bytes(out[111..115].try_into().unwrap()), keep.len() as u32);
    assert_eq!(u32::from_le_bytes(out[115..119].try_into().unwrap()), 0);
    // Bounds of what is kept, on the file's millimetre grid.
    let on_grid = |v: f64, o: f64| ((v - o) / SCALE).round() * SCALE + o;
    assert_eq!(f64_at(&out, 187), on_grid(pts[keep[0]].x, OFFSET[0]));
    assert_eq!(f64_at(&out, 179), on_grid(pts[*keep.last().unwrap()].x, OFFSET[0]));
    assert_eq!(f64_at(&out, 203), on_grid(pts[0].y, OFFSET[1]));
    // The file's own VLR is kept, beside the LASzip record.
    assert_eq!(u32::from_le_bytes(out[100..104].try_into().unwrap()), 2);
    assert!(out.windows(13).any(|w| w == b"a VLR to keep"));
}

#[test]
fn las_1_4_keeps_extra_bytes_and_evlrs() {
    let (pts, keep) = sample();
    let (file, records, evlr) = las(&pts, true);
    let (out, summary) = export(&file, None);

    assert_eq!(summary.point_format, 6);
    let header = read_las_header(&BytesSource(out.clone())).unwrap();
    assert_eq!(header.version, "1.4");
    assert_eq!(header.point_length, 32);
    assert_eq!(header.point_count, keep.len() as u64);
    // Format 6: the legacy count stays 0, the 64-bit one counts.
    assert_eq!(u32::from_le_bytes(out[107..111].try_into().unwrap()), 0);
    assert_eq!(u64::from_le_bytes(out[247..255].try_into().unwrap()), keep.len() as u64);
    let expected: Vec<Vec<u8>> = keep.iter().map(|&k| records[k].clone()).collect();
    assert_eq!(records_of(&out), expected);
    // The EVLR moved behind the compressed points, unchanged.
    let at = u64::from_le_bytes(out[235..243].try_into().unwrap()) as usize;
    assert_eq!(u32::from_le_bytes(out[243..247].try_into().unwrap()), 1);
    assert_eq!(&out[at..at + evlr.len()], &evlr[..]);
    assert_eq!(at + evlr.len(), out.len());
}

#[test]
fn laz_in_gives_the_same_file_as_las_in() {
    let (pts, _) = sample();
    let (file, _, _) = las(&pts, true);
    // A LAZ of every point: the export of the file on a voxel (0.1 mm) finer than its grid (1 mm).
    let source = BytesSource(file.clone());
    let Header::Las(h) = read_cloud_header(&source).unwrap() else {
        unreachable!()
    };
    let mut laz = Cursor::new(Vec::new());
    {
        let mut w = ExportWriter::las(&source, &h, &mut laz, Some(1e-4), 2_000_000).unwrap();
        let mut tiles = MemoryWriter::default();
        import_levels_with(
            &source,
            &Header::Las(h.clone()),
            None,
            vec![&mut tiles as &mut dyn Writer],
            &[1],
            None,
            None,
            None,
            Some(&mut w as &mut dyn PointSink),
        )
        .unwrap();
        assert_eq!(w.finish().unwrap().points, pts.len() as u64);
    }
    let laz = laz.into_inner();
    assert_eq!(records_of(&laz).len(), pts.len());
    assert_eq!(export(&laz, None).0, export(&file, None).0);
}

#[test]
fn a_voxel_is_counted_from_the_origin_on_both_sides_of_it() {
    // Coordinates around 0: -1 mm and +1 mm lie in two voxels, +1 and +4 mm in one.
    let mk = |x: f64| Pt {
        x: OFFSET[0] + x,
        y: OFFSET[1] + 0.0001,
        z: 0.0001,
        i: 0,
        ret: 1,
        t: 0.0,
    };
    let pts = vec![mk(-0.001), mk(0.001), mk(0.004), mk(-0.004), mk(-0.006)];
    let (file, records, _) = las(&pts, false);
    let (out, _) = export(&file, None);
    // 700000 m is a whole number of voxels: the voxel edges lie at …, -5 mm, 0, 5 mm, …
    assert_eq!(records_of(&out), vec![records[0].clone(), records[1].clone(), records[4].clone()]);
}

#[test]
fn a_point_on_a_voxel_edge_falls_on_the_same_side_each_time() {
    // A file on a millimetre grid, one point per millimetre for 5 m: every fifth
    // millimetre is a voxel's edge, so exactly one point in five is kept — the one on it.
    let pts: Vec<Pt> = (0..5000)
        .map(|k| Pt {
            x: OFFSET[0] + 10.0 + k as f64 * 0.001,
            y: OFFSET[1] + 20.0,
            z: 101.0,
            i: 0,
            ret: 1,
            t: 0.0,
        })
        .collect();
    let (file, records, _) = las(&pts, false);
    let (out, summary) = export(&file, None);
    assert_eq!(summary.points, 1000);
    let expected: Vec<Vec<u8>> = (0..5000).step_by(5).map(|k| records[k].clone()).collect();
    assert_eq!(records_of(&out), expected);
}

#[test]
fn a_voxel_finer_than_a_tile_holds_is_refused() {
    let (file, _, _) = las(&sample().0, false);
    let source = BytesSource(file);
    let Header::Las(h) = read_cloud_header(&source).unwrap() else {
        unreachable!()
    };
    for voxel in [1e-6, 2e-5, 0.0, -0.005, f64::NAN, 3.0] {
        assert!(ExportWriter::las(&source, &h, Cursor::new(Vec::new()), Some(voxel), 1).is_err(), "{voxel}");
    }
}

#[test]
fn a_voxel_is_forgotten_with_its_tile() {
    // The same place twice, 120 000 points apart elsewhere (tiles are forgotten
    // between batches, a batch of LAS being 50 000 points): with the tile kept in
    // mind the second visit adds nothing; forgotten after 10 000 points, it adds
    // its point again.
    let here = Pt {
        x: 700_001.000_1,
        y: 5_600_001.000_1,
        z: 1.0001,
        i: 0,
        ret: 1,
        t: 0.0,
    };
    let mut pts = vec![here];
    for n in 0..120_000 {
        pts.push(Pt {
            x: 700_100.0 + (n % 300) as f64 * 0.01,
            y: 5_600_100.0 + (n / 300) as f64 * 0.01,
            ..here
        });
    }
    pts.push(here);
    let (file, _, _) = las(&pts, false);
    assert_eq!(export(&file, None).1.points, 120_001);
    assert_eq!(export(&file, Some(10_000)).1.points, 120_002);
}

#[test]
fn e57_is_written_as_las_1_4_on_a_tenth_of_a_millimetre() {
    for (name, rgb) in [("color_rgb.e57", true), ("scaled_pose.e57", false), ("spherical_two_scans.e57", false)] {
        let file = std::fs::read(format!("{FIXTURES}{name}")).unwrap();
        let source = BytesSource(file.clone());
        let header = read_cloud_header(&source).unwrap();
        // What the E57 holds, thinned as the export thins it.
        let mut want = Vec::new();
        let mut seen = HashSet::new();
        read_cloud_points(&source, &header, ReadOptions::default(), &mut |b: Batch| {
            for k in 0..b.count {
                // In whole units of 10 µm, as the export counts.
                let g = |v: f64| ((v / 1e-5).round() as i64).div_euclid((EXPORT_VOXEL / 1e-5).round() as i64);
                let key = (g(b.x[k]), g(b.y[k]), g(b.z[k]));
                if seen.insert(key) {
                    want.push([
                        b.x[k],
                        b.y[k],
                        b.z[k],
                        f64::from(b.intensity[k]),
                        b.red.as_ref().map_or(0.0, |r| f64::from(r[k])),
                    ]);
                }
            }
            Ok(())
        })
        .unwrap();

        let (out, summary) = export(&file, None);
        assert_eq!(summary.points, want.len() as u64, "{name}");
        assert_eq!(summary.point_format, if rgb { 7 } else { 6 }, "{name}");
        let back = BytesSource(out);
        let h = read_las_header(&back).unwrap();
        assert_eq!(h.version, "1.4");
        assert_eq!(h.rgb, rgb);
        assert_eq!(h.scale, [0.0001; 3]);
        let mut got = Vec::new();
        read_cloud_points(&back, &Header::Las(h), ReadOptions::default(), &mut |b: Batch| {
            for k in 0..b.count {
                got.push([
                    b.x[k],
                    b.y[k],
                    b.z[k],
                    f64::from(b.intensity[k]),
                    b.red.as_ref().map_or(0.0, |r| f64::from(r[k])),
                ]);
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(got.len(), want.len());
        for (g, w) in got.iter().zip(&want) {
            for a in 0..3 {
                assert!((g[a] - w[a]).abs() <= 0.00005 + 1e-9, "{name}: {g:?} {w:?}");
            }
            assert_eq!(g[3], w[3]);
            assert_eq!(g[4], w[4]);
        }
    }
}

/// A whole delivery thinned as the browser does it before an upload
/// (`write_export`): streamed, its head written last, the same file as the
/// export the server makes in its pass — for LAS, LAZ and E57.
#[test]
fn a_delivery_thinned_and_streamed_is_the_server_s_export_file_byte_for_byte() {
    use rail_across_pointcloud::export::{HeadStream, write_export};
    let (pts, _) = sample();
    let (las12, _, _) = las(&pts, false);
    let (las14, _, _) = las(&pts, true);
    let mut files = vec![las12, las14];
    // A LAZ of the same points, written by the export itself.
    let all = {
        let source = BytesSource(files[0].clone());
        let header = read_cloud_header(&source).unwrap();
        let (mut head, mut body) = (Vec::new(), Vec::new());
        let (h, _) = write_export(
            &source,
            &header,
            None,
            &mut |b| {
                body.extend_from_slice(b);
                Ok(())
            },
            &mut |_| {},
        )
        .unwrap();
        head.extend_from_slice(&h);
        head.extend_from_slice(&body);
        head
    };
    files.push(all);
    for name in ["color_rgb.e57", "scaled_pose.e57"] {
        files.push(std::fs::read(format!("{FIXTURES}{name}")).unwrap());
    }
    for (k, file) in files.iter().enumerate() {
        let (want, summary) = export(file, None);
        let source = BytesSource(file.clone());
        let header = read_cloud_header(&source).unwrap();
        let mut body = Vec::new();
        let mut shares = Vec::new();
        let (head, streamed) = write_export(
            &source,
            &header,
            Some(EXPORT_VOXEL),
            &mut |b| {
                body.extend_from_slice(b);
                Ok(())
            },
            &mut |s| shares.push(s),
        )
        .unwrap();
        let mut got = head;
        got.extend_from_slice(&body);
        assert_eq!(got.len(), want.len(), "file {k}");
        assert!(got == want, "file {k}: not the same bytes");
        assert_eq!((streamed.points, streamed.bytes), (summary.points, summary.bytes), "file {k}");
        assert_eq!(shares.last().copied(), Some(1.0));
    }
    // Writing where it cannot be kept is refused, not written wrong.
    use std::io::{Seek, SeekFrom, Write};
    let mut s = HeadStream::new(4, |_: &[u8]| Ok(()));
    s.write_all(&[1; 3_000_000]).unwrap();
    assert!(s.seek(SeekFrom::Start(1000)).is_err());
    s.seek(SeekFrom::Start(1)).unwrap();
    s.write_all(&[9, 9]).unwrap();
    // The head's last byte is written, what would go behind the bytes handed on is refused.
    assert!(s.write_all(&[9; 8]).is_err());
    assert_eq!(s.finish().unwrap(), vec![1, 9, 9, 9]);
}
