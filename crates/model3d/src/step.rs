// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The text of an IFC file (ISO 10303-21): numbered entity instances, their
//! values — reals always with a point, strings with their quotes doubled and
//! what is not ASCII as `\X2\…\X0\` —, and IFC's 22-character GlobalIds.

use std::fmt::Write as _;

pub struct Step {
    data: String,
    next: usize,
}

impl Step {
    pub fn new() -> Step {
        Step { data: String::new(), next: 1 }
    }

    /// An entity instance `#n=ENTITY(args);`, its number.
    pub fn add(&mut self, entity: &str, args: &str) -> usize {
        let n = self.next;
        self.next += 1;
        let _ = writeln!(self.data, "#{n}={entity}({args});");
        n
    }

    /// The whole file: its header and the instances.
    pub fn finish(self, file_name: &str, time: &str, application: &str) -> String {
        let mut out = String::with_capacity(self.data.len() + 512);
        out.push_str("ISO-10303-21;\nHEADER;\n");
        out.push_str("FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\n");
        let _ = writeln!(
            out,
            "FILE_NAME({},{},(''),(''),{},{},'');",
            string(file_name),
            string(time),
            string(application),
            string(application)
        );
        out.push_str("FILE_SCHEMA(('IFC4X3_ADD2'));\nENDSEC;\nDATA;\n");
        out.push_str(&self.data);
        out.push_str("ENDSEC;\nEND-ISO-10303-21;\n");
        out
    }
}

/// A real as STEP writes it.
pub fn real(v: f64) -> String {
    if !v.is_finite() {
        return "0.".into();
    }
    let v = if v == 0.0 { 0.0 } else { v };
    let s = format!("{v}");
    if s.contains('.') || s.contains('e') || s.contains('E') {
        s
    } else {
        format!("{s}.")
    }
}

/// A real to 0.1 mm, for a mesh's points.
pub fn coord(v: f64) -> String {
    real((v * 1e4).round() / 1e4)
}

/// A string as STEP writes it.
pub fn string(s: &str) -> String {
    let mut out = String::from("'");
    for c in s.chars() {
        match c {
            '\'' => out.push_str("''"),
            '\\' => out.push_str("\\\\"),
            ' '..='~' => out.push(c),
            _ => {
                out.push_str("\\X2\\");
                let mut buf = [0u16; 2];
                for u in c.encode_utf16(&mut buf) {
                    let _ = write!(out, "{u:04X}");
                }
                out.push_str("\\X0\\");
            }
        }
    }
    out.push('\'');
    out
}

/// An optional string: `$` where there is none.
pub fn opt_string(s: Option<&str>) -> String {
    s.map(string).unwrap_or_else(|| "$".into())
}

/// A list of references.
pub fn refs(ids: &[usize]) -> String {
    let items: Vec<String> = ids.iter().map(|i| format!("#{i}")).collect();
    format!("({})", items.join(","))
}

fn fnv(s: &str, basis: u64) -> u64 {
    s.bytes().fold(basis, |h, c| (h ^ u64::from(c)).wrapping_mul(0x0000_0100_0000_01b3))
}

const GUID_CHARS: &[u8; 64] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/// The GlobalId of a thing named `name`: 128 bits made from the name — the
/// same every time, so a file written again keeps its ids —, in IFC's
/// 22-character form.
pub fn guid(name: &str) -> String {
    let hi = fnv(name, 0xcbf2_9ce4_8422_2325);
    let lo = fnv(name, 0x8422_2325_cbf2_9ce4) ^ hi.rotate_left(29);
    // A UUID of version 8, variant 1, as the PlanPro export makes them.
    let hi = (hi & 0xffff_ffff_ffff_0fff) | 0x0000_0000_0000_8000;
    let lo = (lo & 0x3fff_ffff_ffff_ffff) | 0x8000_0000_0000_0000;
    let n = (u128::from(hi) << 64) | u128::from(lo);
    let mut out = String::with_capacity(22);
    out.push(GUID_CHARS[(n >> 126) as usize] as char);
    for i in (0..21).rev() {
        out.push(GUID_CHARS[((n >> (6 * i)) & 63) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_as_step_writes_them() {
        assert_eq!(real(1.0), "1.");
        assert_eq!(real(-0.0), "0.");
        assert_eq!(real(0.25), "0.25");
        assert_eq!(coord(12.345_678), "12.3457");
        assert_eq!(string("Gleis 'A' Süd\\"), "'Gleis ''A'' S\\X2\\00FC\\X0\\d\\\\'");
    }

    #[test]
    fn a_guid_is_22_characters_and_the_same_for_the_same_name() {
        let g = guid("track:abc");
        assert_eq!(g.len(), 22);
        assert!(matches!(g.as_bytes()[0], b'0'..=b'3'));
        assert_eq!(g, guid("track:abc"));
        assert_ne!(g, guid("track:abd"));
    }
}
