// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The export file of a cloud: its points thinned to at most one per voxel of
//! `EXPORT_VOXEL` (5 mm) and written as LAZ, made in the same pass as the
//! tiles, for a `.railacross` container to carry.
//!
//! - **LAS/LAZ** keeps every kept point's record as the file holds it — GPS
//!   time, classification, returns, extra bytes —, the header and the VLRs and
//!   EVLRs of the file (its coordinate system among them); only the counts, the
//!   bounds and the LASzip record are its own.
//! - **E57** has no records: each point is written as LAS 1.4 format 6 (7 with
//!   colour) on a 0.1 mm grid, as the original level keeps E57.
//!
//! The voxels are counted in the file's own plane from the origin, in whole
//! units of 10 µm, as the original level's tiles are. A voxel is kept in mind for as long as its
//! 2 × 2 m tile is (`idle` points): a later pass over the same place — the way
//! back of a mobile mapping run — may add a point to a voxel that has one. The
//! records keep the order the file gives them.

use std::collections::{HashMap, HashSet};
use std::io::{Seek, SeekFrom, Write};

use laz::{LasZipCompressor, LazItemRecordBuilder, LazVlr, LazVlrBuilder};

use crate::las::LasHeader;
use crate::source::Source;
use crate::{Batch, Error, Result};

/// Edge of the voxel the export file keeps one point of [m].
pub const EXPORT_VOXEL: f64 = 0.005;
/// Edge of the squares a voxel is remembered by [m], the tiles' edge.
const TILE: f64 = 2.0;
/// The grid points without records are written on [m] (`E57_GRID_STEP` of the tiles).
const POINTS_SCALE: f64 = 0.0001;
/// Points per LAZ chunk, LASzip's default.
const CHUNK: u32 = 50_000;
const LASZIP_USER_ID: &[u8] = b"laszip encoded";
const LASZIP_RECORD_ID: u16 = 22204;
const GENERATOR: &[u8] = b"Rail-Across-Suite";

/// The length of a record of each point format without extra bytes.
const RECORD_LENGTH: [usize; 11] = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];

/// What was written.
#[derive(Clone, Debug, PartialEq)]
pub struct ExportSummary {
    /// Points in the file.
    pub points: u64,
    /// Bytes of the file.
    pub bytes: u64,
    /// The voxel it was thinned to [m]; None where every point was written.
    pub voxel: Option<f64>,
    /// Its point format (LAS 0–10).
    pub point_format: u8,
}

/// Where the points go besides the tiles (`import_levels_with`): each point
/// read with its place in the file's own plane, and the end of each batch.
pub trait PointSink {
    fn add(&mut self, batch: &Batch, k: usize, x: f64, y: f64, z: f64);
    fn batch_done(&mut self);
}

/// Units the voxels are counted in [m]: a place is rounded to them first, so
/// a point on a voxel's edge — every fifth millimetre of a file on a
/// millimetre grid — falls on the same side each time, as the tiles' levels
/// count theirs in whole units.
const UNIT: f64 = 1e-5;

/// The voxels seen, by tile, forgotten with the tile. A voxel's key is its
/// height index (32 bits) and its place in the tile (32 bits): a tile holds at
/// most 65 536 × 65 536 voxels.
struct Thinning {
    voxel: f64,
    units: i64,
    per: i64,
    tiles: HashMap<(i64, i64), (HashSet<u64>, u64)>,
    seen: u64,
    idle: u64,
}

impl Thinning {
    fn new(voxel: f64, idle: u64) -> Result<Self> {
        let units = (voxel / UNIT).round();
        let per = (TILE / voxel).round();
        if !(voxel <= TILE && units >= 1.0 && per <= 65536.0) {
            return Err(Error::msg(format!(
                "export: a voxel of {voxel} m is not between {} m and {TILE} m",
                TILE / 65536.0
            )));
        }
        Ok(Thinning {
            voxel,
            units: units as i64,
            per: per as i64,
            tiles: HashMap::new(),
            seen: 0,
            idle,
        })
    }

    /// Whether (x, y, z) is the first point of its voxel. A point more than
    /// 2³¹ voxels above or below 0 is always kept.
    fn first(&mut self, x: f64, y: f64, z: f64) -> bool {
        let g = |v: f64| ((v / UNIT).round() as i64).div_euclid(self.units);
        let (gx, gy, gz) = (g(x), g(y), g(z));
        self.seen += 1;
        let tile = self
            .tiles
            .entry((gx.div_euclid(self.per), gy.div_euclid(self.per)))
            .or_insert_with(|| (HashSet::new(), 0));
        tile.1 = self.seen;
        let Ok(gz) = i32::try_from(gz) else { return true };
        let place = (gy.rem_euclid(self.per) * self.per + gx.rem_euclid(self.per)) as u64;
        tile.0.insert((u64::from(gz as u32) << 32) | place)
    }

    fn forget_idle(&mut self) {
        let (seen, idle) = (self.seen, self.idle);
        self.tiles.retain(|_, t| seen - t.1 <= idle);
    }
}

/// The share of `points` (x, y, z in the file's plane) the export file keeps
/// at `voxel`, by the very rule it is thinned by.
pub fn kept_share(points: &[[f64; 3]], voxel: f64) -> Result<f64> {
    let mut t = Thinning::new(voxel, u64::MAX)?;
    let kept = points.iter().filter(|p| t.first(p[0], p[1], p[2])).count();
    Ok(if points.is_empty() { 1.0 } else { kept as f64 / points.len() as f64 })
}

/// The voxel edges an export file may be thinned to [m].
pub const EXPORT_VOXEL_RANGE: (f64, f64) = (0.001, 1.0);

/// What the file's header is made from.
enum Origin {
    /// The file's header bytes (`header_size`), its VLRs but the LASzip one,
    /// and its EVLRs, all as stored.
    Las {
        head: Vec<u8>,
        minor: u8,
        evlrs: Vec<u8>,
        evlr_count: u32,
    },
    /// Points without records (E57, Draco): the origin of the grid, chosen
    /// at the first point.
    Points { offset: Option<[f64; 3]> },
}

/// The export file being written: `add` each point, `finish` at the end.
pub struct ExportWriter<'a, W: Write + Seek + Send + 'a> {
    compressor: Option<LasZipCompressor<'a, W>>,
    origin: Origin,
    point_format: u8,
    point_length: usize,
    scale: [f64; 3],
    offset: [f64; 3],
    data_offset: u32,
    vlr_count: u32,
    thinning: Option<Thinning>,
    points: u64,
    by_return: [u64; 15],
    min: [i32; 3],
    max: [i32; 3],
    record: Vec<u8>,
    error: Option<Error>,
}

/// One VLR's bytes: its 54-byte header and its body.
fn vlr(user_id: &[u8], record_id: u16, description: &[u8], body: &[u8]) -> Vec<u8> {
    let mut v = vec![0u8; 54];
    v[2..2 + user_id.len().min(16)].copy_from_slice(&user_id[..user_id.len().min(16)]);
    v[18..20].copy_from_slice(&record_id.to_le_bytes());
    v[20..22].copy_from_slice(&(body.len() as u16).to_le_bytes());
    v[22..22 + description.len().min(32)].copy_from_slice(&description[..description.len().min(32)]);
    v.extend_from_slice(body);
    v
}

fn laszip_vlr(point_format: u8, point_length: usize) -> Result<(LazVlr, Vec<u8>)> {
    let standard = *RECORD_LENGTH
        .get(point_format as usize)
        .ok_or_else(|| Error::msg(format!("export: point format {point_format} is not supported")))?;
    if point_length < standard {
        return Err(Error::msg(format!(
            "export: a record of format {point_format} is {standard} bytes, the file says {point_length}"
        )));
    }
    let items =
        LazItemRecordBuilder::default_for_point_format_id(point_format, (point_length - standard) as u16).map_err(|e| Error::msg(format!("export: {e}")))?;
    let laz = LazVlrBuilder::new(items).with_fixed_chunk_size(CHUNK).build();
    let mut body = Vec::new();
    laz.write_to(&mut body)?;
    Ok((laz, vlr(LASZIP_USER_ID, LASZIP_RECORD_ID, LazVlr::DESCRIPTION.as_bytes(), &body)))
}

fn is_laszip(user_id: &[u8], record_id: u16) -> bool {
    user_id.split(|b| *b == 0).next() == Some(LASZIP_USER_ID) && record_id == LASZIP_RECORD_ID
}

fn u16_at(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}

fn u64_at(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

fn put<const N: usize>(b: &mut [u8], at: usize, v: [u8; N]) {
    b[at..at + N].copy_from_slice(&v);
}

impl<'a, W: Write + Seek + Send + 'a> ExportWriter<'a, W> {
    /// The export file of a LAS/LAZ file, written to `out`; `idle` as the
    /// import's (points after which an untouched tile is forgotten).
    pub fn las(source: &dyn Source, header: &LasHeader, mut out: W, voxel: Option<f64>, idle: u64) -> Result<Self> {
        let head_bytes = source.read(0, header.point_data_offset as usize)?;
        if head_bytes.len() < 227 {
            return Err(Error::msg("export: the file's header is cut short"));
        }
        let header_size = u16_at(&head_bytes, 94) as usize;
        let minor = head_bytes[25];
        if head_bytes.len() < header_size {
            return Err(Error::msg("export: the file's header is cut short"));
        }
        let (laz, laszip) = laszip_vlr(header.point_format, header.point_length)?;
        // The file's VLRs, the LASzip one left out: ours takes its place.
        let mut vlrs = Vec::new();
        let mut vlr_count = 0u32;
        let mut at = header_size;
        for _ in 0..u32_at(&head_bytes, 100) {
            if at + 54 > head_bytes.len() {
                break;
            }
            let length = u16_at(&head_bytes, at + 20) as usize;
            let end = (at + 54 + length).min(head_bytes.len());
            if !is_laszip(&head_bytes[at + 2..at + 18], u16_at(&head_bytes, at + 18)) {
                vlrs.extend_from_slice(&head_bytes[at..end]);
                vlr_count += 1;
            }
            at = end;
        }
        vlrs.extend_from_slice(&laszip);
        vlr_count += 1;
        // LAS 1.4: the EVLRs after the points, as stored.
        let (mut evlrs, mut evlr_count) = (Vec::new(), 0u32);
        if minor >= 4 && header_size >= 375 {
            let (start, count) = (u64_at(&head_bytes, 235), u32_at(&head_bytes, 243));
            let mut at = start;
            for _ in 0..count {
                if start == 0 || at + 60 > source.size() {
                    break;
                }
                let h = source.read(at, 60)?;
                let length = u64_at(&h, 20);
                if at + 60 + length > source.size() {
                    break;
                }
                if !is_laszip(&h[2..18], u16_at(&h, 18)) {
                    evlrs.extend(source.read(at, (60 + length) as usize)?);
                    evlr_count += 1;
                }
                at += 60 + length;
            }
        }
        let data_offset = header_size + vlrs.len();
        let head = head_bytes[..header_size].to_vec();
        out.write_all(&head)?;
        out.write_all(&vlrs)?;
        Self::start(
            out,
            laz,
            Origin::Las {
                head,
                minor,
                evlrs,
                evlr_count,
            },
            header.point_format,
            header.point_length,
            header.scale,
            header.offset,
            data_offset,
            vlr_count,
            voxel,
            idle,
        )
    }

    /// The export file of an E57 file: LAS 1.4, format 6, or 7 with colour.
    pub fn e57(rgb: bool, out: W, voxel: Option<f64>, idle: u64) -> Result<Self> {
        Self::points(rgb, out, voxel, idle)
    }

    /// A LAZ file of points that come without records — an E57's, a Draco
    /// file's: LAS 1.4, format 6 (7 with colour), on 0.1 mm; thinned to
    /// `voxel` where one is given, else every point written.
    pub fn points(rgb: bool, mut out: W, voxel: Option<f64>, idle: u64) -> Result<Self> {
        let (point_format, point_length) = if rgb { (7u8, 36usize) } else { (6, 30) };
        let (laz, laszip) = laszip_vlr(point_format, point_length)?;
        out.write_all(&[0u8; 375])?;
        out.write_all(&laszip)?;
        Self::start(
            out,
            laz,
            Origin::Points { offset: None },
            point_format,
            point_length,
            [POINTS_SCALE; 3],
            [0.0; 3],
            375 + laszip.len(),
            1,
            voxel,
            idle,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn start(
        out: W,
        laz: LazVlr,
        origin: Origin,
        point_format: u8,
        point_length: usize,
        scale: [f64; 3],
        offset: [f64; 3],
        data_offset: usize,
        vlr_count: u32,
        voxel: Option<f64>,
        idle: u64,
    ) -> Result<Self> {
        let data_offset = u32::try_from(data_offset).map_err(|_| Error::msg("export: the VLRs are too long"))?;
        let compressor = LasZipCompressor::new(out, laz).map_err(|e| Error::msg(format!("export: {e}")))?;
        Ok(ExportWriter {
            compressor: Some(compressor),
            origin,
            point_format,
            point_length,
            scale,
            offset,
            data_offset,
            vlr_count,
            thinning: voxel.map(|v| Thinning::new(v, idle)).transpose()?,
            points: 0,
            by_return: [0; 15],
            min: [i32::MAX; 3],
            max: [i32::MIN; 3],
            record: vec![0; point_length],
            error: None,
        })
    }

    /// The record of point k of a batch without records: its place on the grid, its
    /// intensity and colour, one return of one.
    fn points_record(&mut self, batch: &Batch, k: usize, x: f64, y: f64, z: f64) -> Result<()> {
        let Origin::Points { offset } = &mut self.origin else { unreachable!() };
        let o = *offset.get_or_insert_with(|| [(x / 1000.0).floor() * 1000.0, (y / 1000.0).floor() * 1000.0, (z / 1000.0).floor() * 1000.0]);
        self.offset = o;
        let r = &mut self.record;
        r.fill(0);
        for (a, (v, o)) in [x, y, z].into_iter().zip(o).enumerate() {
            let q = ((v - o) / POINTS_SCALE).round();
            if !(f64::from(i32::MIN)..=f64::from(i32::MAX)).contains(&q) {
                return Err(Error::msg("export: a point lies more than 214 km from the first one"));
            }
            put(r, 4 * a, (q as i32).to_le_bytes());
        }
        put(r, 12, batch.intensity[k].to_le_bytes());
        r[14] = 0x11;
        if let (Some(red), Some(green), Some(blue)) = (&batch.red, &batch.green, &batch.blue) {
            put(r, 30, red[k].to_le_bytes());
            put(r, 32, green[k].to_le_bytes());
            put(r, 34, blue[k].to_le_bytes());
        }
        Ok(())
    }

    fn write(&mut self, batch: &Batch, k: usize, x: f64, y: f64, z: f64) -> Result<()> {
        if self.thinning.as_mut().is_some_and(|t| !t.first(x, y, z)) {
            return Ok(());
        }
        let len = self.point_length;
        let record: &[u8] = match self.origin {
            Origin::Las { .. } => batch
                .raw
                .as_deref()
                .and_then(|raw| raw.get(k * len..(k + 1) * len))
                .ok_or_else(|| Error::msg("export: the reader gave no records"))?,
            Origin::Points { .. } => {
                self.points_record(batch, k, x, y, z)?;
                &self.record
            }
        };
        for a in 0..3 {
            let v = i32::from_le_bytes(record[4 * a..4 * a + 4].try_into().unwrap());
            self.min[a] = self.min[a].min(v);
            self.max[a] = self.max[a].max(v);
        }
        let ret = if self.point_format >= 6 { record[14] & 0x0F } else { record[14] & 0x07 } as usize;
        if (1..=15).contains(&ret) {
            self.by_return[ret - 1] += 1;
        }
        self.compressor.as_mut().unwrap().compress_one(record)?;
        self.points += 1;
        Ok(())
    }

    /// The header with what the file holds now; `evlr_at` where its EVLRs start.
    fn header(&self, evlr_at: u64) -> Result<Vec<u8>> {
        let (mut h, minor, evlr_count) = match &self.origin {
            Origin::Las { head, minor, evlr_count, .. } => (head.clone(), *minor, *evlr_count),
            Origin::Points { .. } => {
                let mut h = vec![0u8; 375];
                h[..4].copy_from_slice(b"LASF");
                // GPS time as adjusted standard time; the coordinate system as WKT (formats 6–10).
                put(&mut h, 6, 0x11u16.to_le_bytes());
                h[24] = 1;
                h[25] = 4;
                h[26..26 + GENERATOR.len()].copy_from_slice(GENERATOR);
                h[58..58 + GENERATOR.len()].copy_from_slice(GENERATOR);
                put(&mut h, 94, 375u16.to_le_bytes());
                (h, 4, 0)
            }
        };
        let legacy = self.point_format <= 5 && self.points <= u64::from(u32::MAX);
        if minor < 4 && self.points > u64::from(u32::MAX) {
            return Err(Error::msg("export: more than 2³² points need LAS 1.4"));
        }
        put(&mut h, 96, self.data_offset.to_le_bytes());
        put(&mut h, 100, self.vlr_count.to_le_bytes());
        h[104] = self.point_format | 0x80;
        put(&mut h, 105, (self.point_length as u16).to_le_bytes());
        put(&mut h, 107, (if legacy { self.points as u32 } else { 0 }).to_le_bytes());
        for r in 0..5 {
            put(&mut h, 111 + 4 * r, (if legacy { self.by_return[r] as u32 } else { 0 }).to_le_bytes());
        }
        for a in 0..3 {
            put(&mut h, 131 + 8 * a, self.scale[a].to_le_bytes());
            put(&mut h, 155 + 8 * a, self.offset[a].to_le_bytes());
            let (lo, hi) = if self.points == 0 {
                (0.0, 0.0)
            } else {
                (
                    f64::from(self.min[a]) * self.scale[a] + self.offset[a],
                    f64::from(self.max[a]) * self.scale[a] + self.offset[a],
                )
            };
            put(&mut h, 179 + 16 * a, hi.to_le_bytes());
            put(&mut h, 187 + 16 * a, lo.to_le_bytes());
        }
        if minor >= 3 && h.len() >= 235 {
            // No waveform data goes with the points.
            put(&mut h, 227, 0u64.to_le_bytes());
            let encoding = u16_at(&h, 6) & !0x02;
            put(&mut h, 6, encoding.to_le_bytes());
        }
        if minor >= 4 && h.len() >= 375 {
            put(&mut h, 235, (if evlr_count > 0 { evlr_at } else { 0 }).to_le_bytes());
            put(&mut h, 243, evlr_count.to_le_bytes());
            put(&mut h, 247, self.points.to_le_bytes());
            for r in 0..15 {
                put(&mut h, 255 + 8 * r, self.by_return[r].to_le_bytes());
            }
        }
        Ok(h)
    }

    /// The file closed: the chunk table, the EVLRs and the header written.
    /// The first error any point met, if one did.
    pub fn finish(mut self) -> Result<ExportSummary> {
        if let Some(e) = self.error.take() {
            return Err(e);
        }
        let mut compressor = self.compressor.take().unwrap();
        compressor.done()?;
        let mut out = compressor.into_inner();
        let evlr_at = out.seek(SeekFrom::End(0))?;
        if let Origin::Las { evlrs, .. } = &self.origin {
            out.write_all(evlrs)?;
        }
        let bytes = out.seek(SeekFrom::End(0))?;
        let header = self.header(evlr_at)?;
        out.seek(SeekFrom::Start(0))?;
        out.write_all(&header)?;
        out.flush()?;
        Ok(ExportSummary {
            points: self.points,
            bytes,
            voxel: self.thinning.as_ref().map(|t| t.voxel),
            point_format: self.point_format,
        })
    }
}

impl<'a, W: Write + Seek + Send + 'a> PointSink for ExportWriter<'a, W> {
    fn add(&mut self, batch: &Batch, k: usize, x: f64, y: f64, z: f64) {
        if self.error.is_some() {
            return;
        }
        if let Err(e) = self.write(batch, k, x, y, z) {
            self.error = Some(e);
        }
    }

    fn batch_done(&mut self) {
        if let Some(t) = self.thinning.as_mut() {
            t.forget_idle();
        }
    }
}

// ── an export file written where only appending is possible ─────────────────

/// A writer for an export file whose bytes go on as they come (`each`, in
/// pieces of about a MiB) — into a browser's upload, never whole in memory —
/// but for its first `head` bytes, kept here: the header, the VLRs and the
/// LASzip chunk table's offset are written again at the end, and only they.
/// Writing anywhere else than at the end is refused.
pub struct HeadStream<F: FnMut(&[u8]) -> std::io::Result<()>> {
    head: Vec<u8>,
    cap: u64,
    /// Bytes handed on, and those waiting to be.
    sent: u64,
    pending: Vec<u8>,
    pos: u64,
    each: F,
}

const PIECE: usize = 1 << 20;

impl<F: FnMut(&[u8]) -> std::io::Result<()>> HeadStream<F> {
    pub fn new(head: u64, each: F) -> Self {
        HeadStream {
            head: Vec::new(),
            cap: head,
            sent: 0,
            pending: Vec::new(),
            pos: 0,
            each,
        }
    }

    fn end(&self) -> u64 {
        if self.sent == 0 && self.pending.is_empty() {
            self.head.len() as u64
        } else {
            self.cap + self.sent + self.pending.len() as u64
        }
    }

    /// The file's first bytes, once it is written; what went on before them goes after.
    pub fn finish(mut self) -> std::io::Result<Vec<u8>> {
        self.flush()?;
        Ok(self.head)
    }
}

impl<F: FnMut(&[u8]) -> std::io::Result<()>> Write for HeadStream<F> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let refuse = || std::io::Error::other("an export file streamed is written at its end or its head only");
        if self.pos < self.cap {
            let at = self.pos as usize;
            if at > self.head.len() {
                return Err(refuse());
            }
            let n = buf.len().min((self.cap - self.pos) as usize);
            let overlap = n.min(self.head.len() - at);
            self.head[at..at + overlap].copy_from_slice(&buf[..overlap]);
            self.head.extend_from_slice(&buf[overlap..n]);
            self.pos += n as u64;
            return Ok(n);
        }
        if self.pos != self.end() || (self.head.len() as u64) < self.cap {
            return Err(refuse());
        }
        self.pending.extend_from_slice(buf);
        self.pos += buf.len() as u64;
        if self.pending.len() >= PIECE {
            self.flush()?;
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        if !self.pending.is_empty() {
            (self.each)(&self.pending)?;
            self.sent += self.pending.len() as u64;
            self.pending.clear();
        }
        Ok(())
    }
}

impl<F: FnMut(&[u8]) -> std::io::Result<()>> Seek for HeadStream<F> {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let end = self.end();
        let at = match to {
            SeekFrom::Start(p) => p as i128,
            SeekFrom::End(d) => end as i128 + d as i128,
            SeekFrom::Current(d) => self.pos as i128 + d as i128,
        };
        if at < 0 || at as u64 > end || (at as u64 >= self.cap && (at as u64) < end) {
            return Err(std::io::Error::other("an export file streamed is sought at its end or its head only"));
        }
        self.pos = at as u64;
        Ok(self.pos)
    }
}

/// The bytes before a file's points the export file of `header` may take at most.
pub fn export_head(header: &crate::import::Header) -> u64 {
    match header {
        // Its header and VLRs as the delivery has them, a LASzip VLR of its own, the chunk table's offset.
        crate::import::Header::Las(h) => h.point_data_offset + 4096,
        crate::import::Header::E57(_) => 4096,
    }
}

/// The export file of a whole delivery, thinned to `voxel` (None: every point,
/// only packed as LAZ), its points' bytes handed to `each` as they come, its
/// head written last; `progress` hears the share of the file read. Returns
/// the head and what was written.
pub fn write_export(
    source: &dyn Source,
    header: &crate::import::Header,
    voxel: Option<f64>,
    each: &mut (dyn FnMut(&[u8]) -> std::io::Result<()> + Send),
    progress: &mut dyn FnMut(f64),
) -> Result<(Vec<u8>, ExportSummary)> {
    use crate::import::{Header, read_cloud_points};
    let mut out = HeadStream::new(export_head(header), each);
    let summary = {
        let mut w = match header {
            Header::Las(h) => ExportWriter::las(source, h, &mut out, voxel, crate::import::IDLE_POINTS)?,
            Header::E57(h) => ExportWriter::e57(h.rgb, &mut out, voxel, crate::import::IDLE_POINTS)?,
        };
        let total = header.point_count().max(1) as f64;
        let mut read = 0u64;
        read_cloud_points(source, header, crate::ReadOptions::default(), &mut |b: Batch| {
            for k in 0..b.count {
                w.add(&b, k, b.x[k], b.y[k], b.z[k]);
            }
            w.batch_done();
            read += b.count as u64;
            progress((read as f64 / total).min(1.0));
            Ok(())
        })?;
        w.finish()?
    };
    progress(1.0);
    Ok((out.finish()?, summary))
}
