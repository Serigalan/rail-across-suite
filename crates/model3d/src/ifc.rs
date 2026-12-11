// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Writing the model as an IFC 4.3 file (IFC4X3_ADD2, decision 0018).
//!
//! The project lies on its site, the site carries a railway (`IfcRailway`),
//! and every track is a part of it (`IfcRailwayPart`, TRACK) holding what
//! stands along it: its rails (`IfcRail`), sleepers (`IfcTrackElement`,
//! SLEEPER — all of one profile one element; a turnout's as Weiche im Detail
//! lays them, one element, in its main track's part), ballast bed (`IfcCourse`,
//! BALLASTBED), the platforms (`IfcSlab`, PLATFORM), buffer stops
//! (`IfcTrackElement`, VEHICLESTOP), signals (`IfcSignal`), masts (`IfcColumn`,
//! MAST), contact wires (`IfcCableSegment`, CONTACTWIRESEGMENT), noise barriers
//! and retaining walls (`IfcWall`) and bridge decks (`IfcSlab`, BRIDGEDECK).
//! Each body is a triangle mesh (`IfcTriangulatedFaceSet`) coloured by its
//! kind, with the suite's id, its plan status and its track in a property set
//! `RailAcross`. Every track has its alignment (`IfcAlignment`) with the
//! horizontal, vertical and cant layouts and a polyline of its axis, aggregated
//! by the project and referenced in its track's part.
//!
//! The coordinates are the project's plane (`IfcProjectedCRS`, its EPSG code)
//! less a point near the middle (`IfcMapConversion`); heights are as the
//! tracks state them (DHHN2016). Ids are made from the suite's by name, so a
//! file written again keeps them.

use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::alignment::alignment;
use crate::frame::Frame;
use crate::scene::{FrameKind, Kind, Note, Object, model_scene, record_of};
use crate::step::{Step, coord, guid, opt_string, real, refs, string};

/// The IFC entity, predefined type and object type of a kind.
fn entity(kind: Kind) -> (&'static str, &'static str, Option<&'static str>) {
    match kind {
        Kind::Rail => ("IFCRAIL", "RAIL", None),
        Kind::Sleepers => ("IFCTRACKELEMENT", "SLEEPER", None),
        Kind::Ballast => ("IFCCOURSE", "BALLASTBED", None),
        Kind::Platform => ("IFCSLAB", "USERDEFINED", Some("PLATFORM")),
        Kind::BufferStop => ("IFCTRACKELEMENT", "VEHICLESTOP", None),
        Kind::Signal => ("IFCSIGNAL", "VISUAL", None),
        Kind::Mast => ("IFCCOLUMN", "USERDEFINED", Some("MAST")),
        Kind::ContactWire => ("IFCCABLESEGMENT", "CONTACTWIRESEGMENT", None),
        Kind::NoiseBarrier => ("IFCWALL", "USERDEFINED", Some("NOISEBARRIER")),
        Kind::RetainingWall => ("IFCWALL", "RETAININGWALL", None),
        Kind::BridgeDeck => ("IFCSLAB", "USERDEFINED", Some("BRIDGEDECK")),
    }
}

/// The name an IFC entity is counted under.
fn pretty(e: &str) -> String {
    match e {
        "IFCRAIL" => "IfcRail",
        "IFCTRACKELEMENT" => "IfcTrackElement",
        "IFCCOURSE" => "IfcCourse",
        "IFCSLAB" => "IfcSlab",
        "IFCSIGNAL" => "IfcSignal",
        "IFCCOLUMN" => "IfcColumn",
        "IFCCABLESEGMENT" => "IfcCableSegment",
        "IFCWALL" => "IfcWall",
        other => other,
    }
    .to_string()
}

struct Writer {
    w: Step,
    wcs: usize,
    body: usize,
    styles: BTreeMap<Kind, usize>,
}

impl Writer {
    fn placement(&mut self, rel: Option<usize>) -> usize {
        let rel = rel.map(|r| format!("#{r}")).unwrap_or_else(|| "$".into());
        self.w.add("IFCLOCALPLACEMENT", &format!("{rel},#{}", self.wcs))
    }

    fn style(&mut self, kind: Kind) -> usize {
        if let Some(s) = self.styles.get(&kind) {
            return *s;
        }
        let [r, g, b] = kind.color();
        let c = self.w.add("IFCCOLOURRGB", &format!("$,{},{},{}", real(r), real(g), real(b)));
        let shading = self.w.add("IFCSURFACESTYLESHADING", &format!("#{c},$"));
        let s = self.w.add("IFCSURFACESTYLE", &format!("{},.BOTH.,(#{shading})", string(kind.key())));
        self.styles.insert(kind, s);
        s
    }

    /// The body of an object: its mesh, every instance placed, as one face set.
    fn shape(&mut self, o: &Object) -> Option<usize> {
        let mesh = o.whole();
        if mesh.is_empty() {
            return None;
        }
        let points: Vec<String> = mesh
            .positions
            .iter()
            .map(|p| format!("({},{},{})", coord(p[0]), coord(p[1]), coord(p[2])))
            .collect();
        let list = self.w.add("IFCCARTESIANPOINTLIST3D", &format!("({}),$", points.join(",")));
        let faces: Vec<String> = mesh.triangles.iter().map(|t| format!("({},{},{})", t[0] + 1, t[1] + 1, t[2] + 1)).collect();
        let set = self.w.add("IFCTRIANGULATEDFACESET", &format!("#{list},$,$,({}),$", faces.join(",")));
        let style = self.style(o.kind);
        self.w.add("IFCSTYLEDITEM", &format!("#{set},(#{style}),$"));
        let rep = self.w.add("IFCSHAPEREPRESENTATION", &format!("#{},'Body','Tessellation',(#{set})", self.body));
        Some(self.w.add("IFCPRODUCTDEFINITIONSHAPE", &format!("$,$,(#{rep})")))
    }

    /// The property set `RailAcross` of an object, bound to it.
    fn properties(&mut self, of: usize, key: &str, values: &[(&str, &str, &str)]) {
        let props: Vec<usize> = values
            .iter()
            .map(|(name, ty, v)| self.w.add("IFCPROPERTYSINGLEVALUE", &format!("{},$,{ty}({}),$", string(name), string(v))))
            .collect();
        let set = self.w.add(
            "IFCPROPERTYSET",
            &format!("{},$,'RailAcross',$,{}", string(&guid(&format!("pset:{key}"))), refs(&props)),
        );
        self.w.add(
            "IFCRELDEFINESBYPROPERTIES",
            &format!("{},$,$,$,(#{of}),#{set}", string(&guid(&format!("pset-rel:{key}")))),
        );
    }
}

/// The project (record or infra-data document) as an IFC 4.3 file:
/// `{ text, counts, notes }` — the file's text, how many objects of each IFC
/// entity it holds, what was not written and why. `options`: `{ day?,
/// domains?, now?, version?, fileName?, kinds?, alignments? }` as the scene
/// takes them, the time stamp, the suite's version and the file's name for its
/// header; `kinds` the kinds of body written (their keys, `rail`, `sleepers`,
/// …; absent: every kind), `alignments` false leaves the alignments out. A
/// track with neither a body nor an alignment written has no part.
pub fn write_ifc(project: &Value, options: &Value) -> Result<Value, String> {
    let scene = model_scene(project, options, FrameKind::Plane)?;
    let record = record_of(project)?;
    let Frame::Plane { epsg, origin } = scene.frame.clone() else {
        unreachable!("the plane frame")
    };
    let opt = |k: &str| options.get(k).and_then(Value::as_str);
    let now = opt("now").unwrap_or("2026-01-01T00:00:00");
    let version = opt("version").unwrap_or("");
    let file_name = opt("fileName").unwrap_or("rail-across.ifc");
    let kinds: Option<Vec<&str>> = options
        .get("kinds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect());
    let written = |k: Kind| kinds.as_ref().is_none_or(|ks| ks.contains(&k.key()));
    let with_alignments = options.get("alignments").and_then(Value::as_bool).unwrap_or(true);
    let project_id = record.get("id").and_then(Value::as_str).unwrap_or("project");
    let key = |s: &str| format!("{project_id}:{s}");

    let mut w = Step::new();
    let unit = |w: &mut Step, ty: &str, name: &str| w.add("IFCSIUNIT", &format!("*,.{ty}.,$,.{name}."));
    let metre = unit(&mut w, "LENGTHUNIT", "METRE");
    let units = [
        metre,
        unit(&mut w, "AREAUNIT", "SQUARE_METRE"),
        unit(&mut w, "VOLUMEUNIT", "CUBIC_METRE"),
        unit(&mut w, "PLANEANGLEUNIT", "RADIAN"),
    ];
    let units = w.add("IFCUNITASSIGNMENT", &refs(&units));
    let zero = w.add("IFCCARTESIANPOINT", "(0.,0.,0.)");
    let wcs = w.add("IFCAXIS2PLACEMENT3D", &format!("#{zero},$,$"));
    let ctx = w.add("IFCGEOMETRICREPRESENTATIONCONTEXT", &format!("$,'Model',3,1.E-05,#{wcs},$"));
    let body = w.add(
        "IFCGEOMETRICREPRESENTATIONSUBCONTEXT",
        &format!("'Body','Model',*,*,*,*,#{ctx},$,.MODEL_VIEW.,$"),
    );
    let axis_ctx = w.add(
        "IFCGEOMETRICREPRESENTATIONSUBCONTEXT",
        &format!("'Axis','Model',*,*,*,*,#{ctx},$,.GRAPH_VIEW.,$"),
    );
    let ifc_project = w.add(
        "IFCPROJECT",
        &format!("{},$,{},$,$,$,$,(#{ctx}),#{units}", string(&guid(&key("project"))), string(&scene.title)),
    );
    let crs = w.add("IFCPROJECTEDCRS", &format!("{},$,$,'EPSG:7837',$,$,#{metre}", string(&format!("EPSG:{epsg}"))));
    w.add(
        "IFCMAPCONVERSION",
        &format!("#{ctx},#{crs},{},{},{},1.,0.,$", real(origin[0]), real(origin[1]), real(origin[2])),
    );

    let mut wr = Writer {
        w,
        wcs,
        body,
        styles: BTreeMap::new(),
    };
    let site_at = wr.placement(None);
    let site = wr.w.add(
        "IFCSITE",
        &format!("{},$,{},$,$,#{site_at},$,$,.ELEMENT.,$,$,$,$,$", string(&guid(&key("site"))), string("Gelände")),
    );
    let railway_at = wr.placement(Some(site_at));
    let railway = wr.w.add(
        "IFCRAILWAY",
        &format!(
            "{},$,{},$,$,#{railway_at},$,$,.ELEMENT.,.NOTDEFINED.",
            string(&guid(&key("railway"))),
            string(&scene.title)
        ),
    );
    wr.w.add(
        "IFCRELAGGREGATES",
        &format!("{},$,$,$,#{site},(#{railway})", string(&guid(&key("site>railway")))),
    );

    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut notes: Vec<Value> = scene.notes.iter().map(Note::to_json).collect();
    let mut parts: Vec<usize> = Vec::new();
    let mut alignments: Vec<usize> = Vec::new();
    let tracks = record.get("tracks").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    for t in &scene.tracks {
        let bodies: Vec<&Object> = scene
            .objects
            .iter()
            .filter(|o| o.track.as_deref() == Some(t.id.as_str()) && written(o.kind))
            .collect();
        if bodies.is_empty() && !with_alignments {
            continue;
        }
        let part_at = wr.placement(Some(railway_at));
        let part = wr.w.add(
            "IFCRAILWAYPART",
            &format!(
                "{},$,{},$,$,#{part_at},$,$,.PARTIAL.,.LONGITUDINAL.,.TRACK.",
                string(&guid(&key(&format!("part:{}", t.id)))),
                string(&t.name)
            ),
        );
        parts.push(part);
        *counts.entry("IfcRailwayPart".into()).or_default() += 1;
        if !t.has_heights {
            notes.push(json!({ "code": "defaulted", "collection": "tracks", "id": t.id, "field": "heights", "value": 0 }));
        }

        // What stands along it.
        let mut elements: Vec<usize> = Vec::new();
        for o in bodies {
            let Some(shape) = wr.shape(o) else { continue };
            let (ent, predefined, object_type) = entity(o.kind);
            let at = wr.placement(Some(part_at));
            let e = wr.w.add(
                ent,
                &format!(
                    "{},$,{},$,{},#{at},#{shape},{},.{predefined}.",
                    string(&guid(&key(&format!("object:{}", o.id)))),
                    string(&o.name),
                    opt_string(object_type),
                    string(&o.source),
                ),
            );
            wr.properties(
                e,
                &key(&o.id),
                &[
                    ("Id", "IFCIDENTIFIER", &o.source),
                    ("Status", "IFCLABEL", o.status),
                    ("Track", "IFCIDENTIFIER", &t.id),
                ],
            );
            elements.push(e);
            *counts.entry(pretty(ent)).or_default() += 1;
        }
        if !elements.is_empty() {
            wr.w.add(
                "IFCRELCONTAINEDINSPATIALSTRUCTURE",
                &format!("{},$,$,$,{},#{part}", string(&guid(&key(&format!("contains:{}", t.id)))), refs(&elements)),
            );
        }

        // Its alignment.
        if !with_alignments {
            continue;
        }
        let Some(track) = tracks.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(t.id.as_str())) else {
            continue;
        };
        let Some(al) = alignment(track, &scene.frame) else { continue };
        let g = |s: &str| string(&guid(&key(&format!("{s}:{}", t.id))));
        let points: Vec<String> = t.axis.iter().map(|p| format!("({},{},{})", coord(p[0]), coord(p[1]), coord(p[2]))).collect();
        let list = wr.w.add("IFCCARTESIANPOINTLIST3D", &format!("({}),$", points.join(",")));
        let curve = wr.w.add("IFCINDEXEDPOLYCURVE", &format!("#{list},$,.F."));
        let rep = wr.w.add("IFCSHAPEREPRESENTATION", &format!("#{axis_ctx},'Axis','Curve3D',(#{curve})"));
        let shape = wr.w.add("IFCPRODUCTDEFINITIONSHAPE", &format!("$,$,(#{rep})"));
        let al_at = wr.placement(Some(site_at));
        let ifc_al = wr.w.add(
            "IFCALIGNMENT",
            &format!("{},$,{},$,$,#{al_at},#{shape},.NOTDEFINED.", g("alignment"), string(&t.name)),
        );
        alignments.push(ifc_al);
        *counts.entry("IfcAlignment".into()).or_default() += 1;
        wr.w.add("IFCRELREFERENCEDINSPATIALSTRUCTURE", &format!("{},$,$,$,(#{ifc_al}),#{part}", g("referenced")));

        let mut layouts = Vec::new();
        let nest = |wr: &mut Writer, layout: usize, designs: Vec<usize>, what: &str| {
            let segs: Vec<usize> = designs
                .iter()
                .enumerate()
                .map(|(i, d)| {
                    wr.w.add("IFCALIGNMENTSEGMENT", &format!("{},$,$,$,$,$,$,#{d}", g(&format!("{what}-segment-{i}"))))
                })
                .collect();
            wr.w.add("IFCRELNESTS", &format!("{},$,$,$,#{layout},{}", g(&format!("{what}-nests")), refs(&segs)));
        };
        let h = wr.w.add("IFCALIGNMENTHORIZONTAL", &format!("{},$,$,$,$,$,$", g("horizontal")));
        let designs: Vec<usize> = al
            .horizontal
            .iter()
            .map(|s| {
                let p = wr.w.add("IFCCARTESIANPOINT", &format!("({},{})", real(s.start[0]), real(s.start[1])));
                wr.w.add(
                    "IFCALIGNMENTHORIZONTALSEGMENT",
                    &format!(
                        "$,$,#{p},{},{},{},{},$,.{}.",
                        real(s.direction),
                        real(s.start_radius),
                        real(s.end_radius),
                        real(s.length),
                        s.kind
                    ),
                )
            })
            .collect();
        nest(&mut wr, h, designs, "horizontal");
        layouts.push(h);
        if !al.vertical.is_empty() {
            let v = wr.w.add("IFCALIGNMENTVERTICAL", &format!("{},$,$,$,$,$,$", g("vertical")));
            let designs: Vec<usize> = al
                .vertical
                .iter()
                .map(|s| {
                    let radius = s.radius.map(real).unwrap_or_else(|| "$".into());
                    wr.w.add(
                        "IFCALIGNMENTVERTICALSEGMENT",
                        &format!(
                            "$,$,{},{},{},{},{},{radius},.{}.",
                            real(s.start),
                            real(s.length),
                            real(s.height),
                            real(s.start_gradient),
                            real(s.end_gradient),
                            s.kind
                        ),
                    )
                })
                .collect();
            nest(&mut wr, v, designs, "vertical");
            layouts.push(v);
        }
        if !al.cant.is_empty() {
            let c = wr.w.add("IFCALIGNMENTCANT", &format!("{},$,$,$,$,$,$,1.5", g("cant")));
            let designs: Vec<usize> = al
                .cant
                .iter()
                .map(|s| {
                    wr.w.add(
                        "IFCALIGNMENTCANTSEGMENT",
                        &format!(
                            "$,$,{},{},{},{},{},{},.{}.",
                            real(s.start),
                            real(s.length),
                            real(s.left.0),
                            real(s.left.1),
                            real(s.right.0),
                            real(s.right.1),
                            s.kind
                        ),
                    )
                })
                .collect();
            nest(&mut wr, c, designs, "cant");
            layouts.push(c);
        }
        wr.w.add("IFCRELNESTS", &format!("{},$,$,$,#{ifc_al},{}", g("layouts"), refs(&layouts)));
    }
    if !parts.is_empty() {
        wr.w.add(
            "IFCRELAGGREGATES",
            &format!("{},$,$,$,#{railway},{}", string(&guid(&key("railway>parts"))), refs(&parts)),
        );
    }
    let mut top = vec![site];
    top.extend(&alignments);
    wr.w.add(
        "IFCRELAGGREGATES",
        &format!("{},$,$,$,#{ifc_project},{}", string(&guid(&key("project>site"))), refs(&top)),
    );

    let application = if version.is_empty() {
        "Rail-Across-Suite".to_string()
    } else {
        format!("Rail-Across-Suite {version}")
    };
    let text = wr.w.finish(file_name, now, &application);
    Ok(json!({ "text": text, "counts": counts, "notes": notes }))
}
