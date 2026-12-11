// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A cloud as Draco (https://google.github.io/draco/), the container's
//! "compressed" form of the export file: point cloud parts of at most
//! `DRACO_PART_POINTS` points each, kd-tree encoded, with
//!
//! - **position** as three Int32 in whole `DRACO_UNIT` (1 mm) from `origin` —
//!   not Float32, which holds a UTM coordinate to half a metre only;
//! - **intensity** as a Generic attribute, one Uint8 (`intensity_shift` bits
//!   dropped, as the tiles keep it);
//! - **colour** as three Uint8 where the cloud has colour (`color_shift`).
//!
//! GPS time, returns and classification are left out. Each part says its
//! layout in its geometry metadata as well (`origin`, `unit`,
//! `intensityShift`, `colorShift`, `generator`), so a part read alone by any
//! Draco decoder can be put back in place; the container reads it from its
//! `clouds.json`.

use draco_core::decoder_buffer::DecoderBuffer;
use draco_core::draco_types::DataType;
use draco_core::encoder_buffer::EncoderBuffer;
use draco_core::encoder_options::EncoderOptions;
use draco_core::geometry_attribute::{GeometryAttributeType, PointAttribute};
use draco_core::geometry_indices::PointIndex;
use draco_core::point_cloud::PointCloud;
use draco_core::point_cloud_decoder::PointCloudDecoder;
use draco_core::point_cloud_encoder::PointCloudEncoder;
use serde_json::{Value, json};

use crate::las::{LasHeader, read_las_points};
use crate::source::Source;
use crate::tiles::{color_shift, intensity_shift};
use crate::{Batch, Error, ReadOptions, Result};

/// The unit positions are counted in [m].
pub const DRACO_UNIT: f64 = 0.001;
/// Points in one part at most: what an encoder holds in memory at once.
pub const DRACO_PART_POINTS: usize = 4_000_000;
/// Draco's kd-tree encoding of point clouds.
const KD_TREE: i32 = 1;
/// Draco's speed setting, 0 (smallest) to 10 (fastest); 5 is its default.
const SPEED: i32 = 5;

/// How the parts of a cloud are laid out.
#[derive(Clone, Debug, PartialEq)]
pub struct DracoLayout {
    /// Where position 0 lies, in the file's own plane [m].
    pub origin: [f64; 3],
    /// What one step of a position is [m].
    pub unit: f64,
    /// Bits the intensity was shifted right by to fit a byte.
    pub intensity_shift: u32,
    /// Bits each colour channel was shifted right by to fit a byte.
    pub color_shift: u32,
    pub rgb: bool,
}

impl DracoLayout {
    pub fn to_json(&self) -> Value {
        json!({
            "origin": self.origin.iter().map(|v| rail_across_js::number(*v)).collect::<Vec<_>>(),
            "unit": self.unit, "intensityShift": self.intensity_shift, "colorShift": self.color_shift, "rgb": self.rgb,
        })
    }

    /// The layout of its JSON, None where it is not one.
    pub fn from_json(v: &Value) -> Option<Self> {
        let origin = v.get("origin")?.as_array()?;
        let origin: Vec<f64> = origin.iter().map(Value::as_f64).collect::<Option<_>>()?;
        let unit = v.get("unit")?.as_f64().filter(|u| u.is_finite() && *u > 0.0)?;
        let shift = |k: &str| v.get(k)?.as_u64().filter(|s| *s <= 8).map(|s| s as u32);
        Some(DracoLayout {
            origin: origin.try_into().ok().filter(|o: &[f64; 3]| o.iter().all(|v| v.is_finite()))?,
            unit,
            intensity_shift: shift("intensityShift")?,
            color_shift: shift("colorShift")?,
            rgb: v.get("rgb")?.as_bool()?,
        })
    }
}

/// One part as encoded: its bytes and how many points it holds.
#[derive(Clone, Debug)]
pub struct DracoPart {
    pub bytes: Vec<u8>,
    pub points: u64,
}

/// The points of one part, gathered until it is full.
#[derive(Default)]
struct Gathered {
    position: Vec<i32>,
    intensity: Vec<u8>,
    color: Vec<u8>,
}

impl Gathered {
    fn len(&self) -> usize {
        self.intensity.len()
    }
}

/// The points of a LAS/LAZ file as Draco parts, each handed to `each` once it
/// is full (`part_points`) and the last at the end; `progress` hears the
/// points read so far after each batch. The origin is the file's lower bounds
/// to the whole metre.
pub fn encode_cloud(
    source: &dyn Source,
    header: &LasHeader,
    part_points: usize,
    each: &mut dyn FnMut(DracoPart) -> Result<()>,
    progress: &mut dyn FnMut(u64),
) -> Result<DracoLayout> {
    let origin = [header.min[0].floor(), header.min[1].floor(), header.min[2].floor()];
    if origin.iter().any(|o| !o.is_finite()) {
        return Err(Error::msg("draco: the file's bounds are not numbers"));
    }
    let part_points = part_points.max(1);
    let mut layout: Option<DracoLayout> = None;
    let mut gathered = Gathered::default();
    let mut read = 0u64;
    read_las_points(source, header, ReadOptions::default(), &mut |b: Batch| {
        let l = layout.get_or_insert_with(|| {
            let max_i = b.intensity[..b.count].iter().copied().max().unwrap_or(0);
            let max_c = [&b.red, &b.green, &b.blue]
                .into_iter()
                .flatten()
                .flat_map(|c| c[..b.count].iter().copied())
                .max()
                .unwrap_or(0);
            DracoLayout {
                origin,
                unit: DRACO_UNIT,
                intensity_shift: intensity_shift(max_i),
                color_shift: if max_c == 0 { 8 } else { color_shift(max_c) },
                rgb: header.rgb,
            }
        });
        for k in 0..b.count {
            for (v, o) in [b.x[k], b.y[k], b.z[k]].into_iter().zip(origin) {
                let q = ((v - o) / l.unit).round();
                if !(f64::from(i32::MIN)..=f64::from(i32::MAX)).contains(&q) {
                    return Err(Error::msg("draco: a point lies outside the file's bounds"));
                }
                gathered.position.push(q as i32);
            }
            gathered.intensity.push((b.intensity[k] >> l.intensity_shift).min(255) as u8);
            if let (true, Some(r), Some(g), Some(bl)) = (l.rgb, &b.red, &b.green, &b.blue) {
                for c in [r[k], g[k], bl[k]] {
                    gathered.color.push((c >> l.color_shift).min(255) as u8);
                }
            }
            if gathered.len() == part_points {
                let full = std::mem::take(&mut gathered);
                let points = full.len() as u64;
                each(DracoPart {
                    bytes: encode_part(&full, l)?,
                    points,
                })?;
            }
        }
        read += b.count as u64;
        progress(read);
        Ok(())
    })?;
    let layout = layout.unwrap_or(DracoLayout {
        origin,
        unit: DRACO_UNIT,
        intensity_shift: 0,
        color_shift: 8,
        rgb: header.rgb,
    });
    if gathered.len() > 0 {
        let points = gathered.len() as u64;
        each(DracoPart {
            bytes: encode_part(&gathered, &layout)?,
            points,
        })?;
    }
    Ok(layout)
}

fn attribute(kind: GeometryAttributeType, components: u8, data_type: DataType, n: usize, bytes: &[u8]) -> PointAttribute {
    let mut a = PointAttribute::new();
    a.init(kind, components, data_type, false, n);
    a.buffer_mut().write(0, bytes);
    a
}

fn encode_part(g: &Gathered, layout: &DracoLayout) -> Result<Vec<u8>> {
    let n = g.len();
    let mut pc = PointCloud::new();
    let position: Vec<u8> = g.position.iter().flat_map(|v| v.to_le_bytes()).collect();
    pc.add_attribute(attribute(GeometryAttributeType::Position, 3, DataType::Int32, n, &position));
    pc.add_attribute(attribute(GeometryAttributeType::Generic, 1, DataType::Uint8, n, &g.intensity));
    if layout.rgb {
        pc.add_attribute(attribute(GeometryAttributeType::Color, 3, DataType::Uint8, n, &g.color));
    }
    let m = pc.metadata_or_insert().metadata_mut();
    let meta = |r: std::result::Result<(), draco_core::status::DracoError>| r.map_err(|e| Error::msg(format!("draco: {e:?}")));
    meta(m.set_f64_array("origin", &layout.origin))?;
    meta(m.set_f64("unit", layout.unit))?;
    meta(m.set_i32("intensityShift", layout.intensity_shift as i32))?;
    meta(m.set_i32("colorShift", layout.color_shift as i32))?;
    meta(m.set_string("generator", "Rail-Across-Suite"))?;
    let mut options = EncoderOptions::new();
    options.set_encoding_method(KD_TREE);
    options.set_global_int("encoding_speed", SPEED);
    options.set_global_int("decoding_speed", SPEED);
    let mut encoder = PointCloudEncoder::new();
    encoder.set_point_cloud(pc);
    let mut out = EncoderBuffer::new();
    encoder.encode(&options, &mut out).map_err(|e| Error::msg(format!("draco: {e:?}")))?;
    Ok(out.data().to_vec())
}

/// The points of one part, back in the file's plane: intensity and colour
/// shifted back to 16 bits.
pub fn decode_part(bytes: &[u8], layout: &DracoLayout) -> Result<Batch> {
    let mut buffer = DecoderBuffer::new(bytes);
    let mut pc = PointCloud::new();
    PointCloudDecoder::new()
        .decode(&mut buffer, &mut pc)
        .map_err(|e| Error::msg(format!("draco: {e:?}")))?;
    let n = pc.num_points();
    let position = pc
        .named_attribute(GeometryAttributeType::Position)
        .ok_or_else(|| Error::msg("draco: no positions"))?;
    let intensity = pc.named_attribute(GeometryAttributeType::Generic);
    let color = pc.named_attribute(GeometryAttributeType::Color).filter(|_| layout.rgb);
    let read = |a: &PointAttribute, k: usize, out: &mut [u8]| {
        let v = a.mapped_index(PointIndex(k as u32)).0 as usize;
        a.buffer().read(v * a.byte_stride() as usize, out);
    };
    let int32 = match (position.data_type(), position.num_components()) {
        (DataType::Int32, 3) => true,
        (DataType::Float32, 3) => false,
        (t, c) => return Err(Error::msg(format!("draco: positions of {c} × {t:?}"))),
    };
    let byte_attribute = |a: &PointAttribute, c: u8| a.data_type() == DataType::Uint8 && a.num_components() == c;
    if intensity.is_some_and(|a| !byte_attribute(a, 1)) || color.is_some_and(|a| !byte_attribute(a, 3)) {
        return Err(Error::msg("draco: intensity or colour not as bytes"));
    }
    let mut batch = Batch::new(n, layout.rgb);
    let mut p = [0u8; 12];
    for k in 0..n {
        read(position, k, &mut p);
        let axis = |a: usize| {
            let b: [u8; 4] = p[4 * a..4 * a + 4].try_into().unwrap();
            if int32 {
                f64::from(i32::from_le_bytes(b)) * layout.unit + layout.origin[a]
            } else {
                f64::from(f32::from_le_bytes(b)) + layout.origin[a]
            }
        };
        (batch.x[k], batch.y[k], batch.z[k]) = (axis(0), axis(1), axis(2));
        if let Some(a) = intensity {
            let mut i = [0u8];
            read(a, k, &mut i);
            batch.intensity[k] = u16::from(i[0]) << layout.intensity_shift;
        }
        if let (Some(a), Some(r), Some(g), Some(b)) = (color, batch.red.as_mut(), batch.green.as_mut(), batch.blue.as_mut()) {
            let mut c = [0u8; 3];
            read(a, k, &mut c);
            (r[k], g[k], b[k]) = (
                u16::from(c[0]) << layout.color_shift,
                u16::from(c[1]) << layout.color_shift,
                u16::from(c[2]) << layout.color_shift,
            );
        }
    }
    Ok(batch)
}
